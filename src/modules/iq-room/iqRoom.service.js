import IQRoom from "../../models/iqRoom.model.js";
import Test from "../../models/test.model.js";
import TestAttempt from "../../models/testAttempt.model.js";
import { ApiError } from "../../common/exceptions/ApiError.js";

// Generate a random 6-character alphanumeric code
const generateRoomCode = () => {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let result = "";
  for (let i = 0; i < 6; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
};

export const createIQRoomService = async ({
  name,
  description,
  creatorId,
  testId,
  maxParticipants,
  durationMinutes,
  startTime,
  endTime,
}) => {
  const test = await Test.findById(testId);
  if (!test) {
    throw new ApiError(404, "Test not found");
  }

  let roomCode;
  let isUnique = false;
  // Ensure uniqueness of room code
  while (!isUnique) {
    roomCode = generateRoomCode();
    const existing = await IQRoom.findOne({ roomCode });
    if (!existing) {
      isUnique = true;
    }
  }

  const room = await IQRoom.create({
    roomCode,
    name,
    description,
    creatorId,
    testId,
    maxParticipants,
    durationMinutes: durationMinutes || test.duration,
    startTime: startTime ? new Date(startTime) : null,
    endTime: endTime ? new Date(endTime) : null,
    status: "WAITING",
  });

  return room;
};

/**
 * `usageGate` (optional): async () => { commit, release } — called only when
 * the user is about to be added as a NEW participant. Re-entering a room and
 * the creator opening their own room never need (or use) quota, so both keep
 * working after the limit is used up.
 */
export const joinIQRoomService = async ({ roomCode, userId, usageGate = null }) => {
  const room = await IQRoom.findOne({ roomCode: roomCode.toUpperCase() });

  if (!room) {
    throw new ApiError(404, "Invalid Room Code");
  }

  if (room.status !== "WAITING") {
    throw new ApiError(400, "Room is no longer accepting participants");
  }

  const hasJoined = (r) => r.participants.some((p) => p.userId.toString() === userId.toString());
  if (hasJoined(room)) return room;

  if (room.participants.length >= room.maxParticipants) {
    throw new ApiError(400, "Room is full");
  }

  const isCreator = room.creatorId?.toString() === userId.toString();
  // Throws the plan's 402 denial before the user is added.
  let usage = null;
  try {
    usage = usageGate && !isCreator ? await usageGate() : null;
  } catch (gateErr) {
    // A parallel request (double click) may have just joined with the last slot.
    const latest = await IQRoom.findById(room._id);
    if (latest && hasJoined(latest)) return latest;
    throw gateErr;
  }

  let updated;
  try {
    // Atomic: no duplicate participant and no overfilling under parallel joins.
    updated = await IQRoom.findOneAndUpdate(
      {
        _id: room._id,
        status: "WAITING",
        "participants.userId": { $ne: userId },
        $expr: { $lt: [{ $size: "$participants" }, "$maxParticipants"] },
      },
      { $push: { participants: { userId } } },
      { returnDocument: "after" }
    );
  } catch (err) {
    await usage?.release();
    throw err;
  }

  if (updated) {
    await usage?.commit(updated._id, "IQRoom");
    return updated;
  }

  await usage?.release();
  const latest = await IQRoom.findById(room._id);
  if (latest && hasJoined(latest)) return latest;
  if (latest && latest.status !== "WAITING") {
    throw new ApiError(400, "Room is no longer accepting participants");
  }
  throw new ApiError(400, "Room is full");
};

export const getIQRoomService = async ({ roomCode }) => {
  const room = await IQRoom.findOne({ roomCode: roomCode.toUpperCase() })
    .populate("creatorId", "firstName lastName email")
    .populate("testId", "title duration marksPerQuestion negativeMarkingPercentage maxAttempts")
    .populate("participants.userId", "firstName lastName email");

  if (!room) {
    throw new ApiError(404, "Room not found");
  }

  return room;
};

export const startIQRoomService = async ({ roomCode, userId }) => {
  const room = await IQRoom.findOne({ roomCode: roomCode.toUpperCase() });

  if (!room) {
    throw new ApiError(404, "Room not found");
  }

  if (room.creatorId.toString() !== userId.toString()) {
    throw new ApiError(403, "Only the creator can start the room");
  }

  if (room.status !== "WAITING") {
    throw new ApiError(400, `Cannot start room in ${room.status} state`);
  }

  room.status = "RUNNING";
  room.startedAt = new Date();
  await room.save();

  return room;
};

// The caller's own attempt for this room — powers the "Result" tab on the
// IQ Room history/detail page. Scoped to both testId AND iqRoomId (not just
// testId) so it can never resolve to an attempt from a different context if
// the same underlying test somehow got attempted outside this room.
export const getMyIQRoomResultService = async ({ roomCode, userId }) => {
  const room = await IQRoom.findOne({ roomCode: roomCode.toUpperCase() }).lean();
  if (!room) {
    throw new ApiError(404, "Room not found");
  }

  const attempt = await TestAttempt.findOne({
    testId: room.testId,
    iqRoomId: room._id,
    studentId: userId,
    status: { $in: ["SUBMITTED", "EVALUATED"] },
  })
    .sort({ submittedAt: -1 })
    .select("_id status")
    .lean();

  return {
    hasResult: Boolean(attempt),
    attemptId: attempt?._id || null,
    status: attempt?.status || null,
  };
};

export const getIQRoomLeaderboardService = async ({ roomCode }) => {
  const room = await IQRoom.findOne({ roomCode: roomCode.toUpperCase() }).lean();
  if (!room) {
    throw new ApiError(404, "Room not found");
  }

  // Fetch all attempts tied to this room
  const attempts = await TestAttempt.find({ iqRoomId: room._id })
    .populate("studentId", "firstName lastName email")
    .lean();

  // Map to leaderboard entries
  const leaderboard = attempts.map(attempt => {
    return {
      userId: attempt.studentId?._id,
      name: attempt.studentId ? `${attempt.studentId.firstName || ''} ${attempt.studentId.lastName || ''}`.trim() || "Unknown" : "Unknown",
      score: attempt.totalScore,
      timeTaken: attempt.timeTakenSeconds,
      correct: attempt.correctAnswersCount,
      wrong: attempt.incorrectAnswersCount,
      skipped: attempt.unattemptedCount,
      submittedAt: attempt.submittedAt,
      status: attempt.status
    };
  });

  // Sort: Highest Score -> Lowest Time -> Earliest Submit
  leaderboard.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.timeTaken !== b.timeTaken) return a.timeTaken - b.timeTaken;
    return new Date(a.submittedAt) - new Date(b.submittedAt);
  });

  // Assign Ranks
  leaderboard.forEach((entry, index) => {
    entry.rank = index + 1;
  });

  return { room, leaderboard };
};

export const getUserIQRoomHistoryService = async (userId) => {
  // Rooms where user is either creator or participant
  const rooms = await IQRoom.find({
    $or: [
      { creatorId: userId },
      { "participants.userId": userId }
    ]
  })
    .sort({ createdAt: -1 })
    .populate("testId", "title")
    .lean();

  return rooms;
};

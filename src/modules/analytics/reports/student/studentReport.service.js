import { ApiError } from "../../../../common/exceptions/ApiError.js";
import { getAttemptIdsWithTestOver } from "../../../test-attempts/services/getAttemptResult.service.js";
import { getResultsForUser } from "../../repository/studentReport.repository.js";
import { generateStudentPDF } from "../generators/pdf.generator.js";
import { generateExcel } from "../generators/excel.generator.js";

export const generateStudentReportService = async ({ user, format, resultId }) => {
  // Fetch results
  let results = await getResultsForUser(user, { resultId });

  // If no results found, return null (NOT throw error)
  if (!results || results.length === 0) {
    return null;
  }

  // A student can't download a report while the test is still running for
  // others (it would let answers be shared). Admins and organizations can.
  if (user?.role === "STUDENT") {
    const over = await getAttemptIdsWithTestOver(results);
    const allowed = results.filter((r) => over.has(String(r._id)));
    if (resultId && !allowed.length) {
      throw new ApiError(403, "The report can be downloaded after the test ends.");
    }
    results = allowed;
    if (!results.length) return null;
  }

  // Generate report
  switch (format) {
    case "pdf":
      return await generateStudentPDF(results, { includeSingleTestHeader: Boolean(resultId) });

    case "excel":
      return await generateExcel(results);

    default:
      return null;
  }
};

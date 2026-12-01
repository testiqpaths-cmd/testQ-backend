import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper to construct Postman URL
function createUrl(rawPath, queryParams = [], pathVariables = {}) {
  // Convert path: e.g. "/api/auth/login" -> raw: "{{baseUrl}}/api/auth/login", path: ["api", "auth", "login"]
  const cleanPath = rawPath.startsWith("/") ? rawPath.slice(1) : rawPath;
  const segments = cleanPath.split("/").map((seg) => {
    if (seg.startsWith(":")) {
      return seg;
    }
    return seg;
  });

  const urlObj = {
    raw: `{{baseUrl}}/${cleanPath}`,
    host: ["{{baseUrl}}"],
    path: segments,
  };

  // Path variables
  const vars = [];
  segments.forEach((seg) => {
    if (seg.startsWith(":")) {
      const key = seg.slice(1);
      vars.push({
        key,
        value: pathVariables[key] || `{{${key}}}`,
        description: `Path parameter ${key}`,
      });
    }
  });

  if (vars.length > 0) {
    urlObj.variable = vars;
  }

  // Query parameters
  if (queryParams && queryParams.length > 0) {
    urlObj.query = queryParams.map((q) => {
      if (typeof q === "string") {
        return { key: q, value: "", disabled: true };
      }
      return {
        key: q.key,
        value: q.value !== undefined ? String(q.value) : "",
        description: q.description || "",
        disabled: q.disabled !== undefined ? q.disabled : true,
      };
    });
    // Add query params to raw url
    const queryString = urlObj.query
      .map((q) => `${q.key}=${encodeURIComponent(q.value)}`)
      .join("&");
    if (queryString) {
      urlObj.raw += `?${queryString}`;
    }
  }

  return urlObj;
}

// Helper to create Request object
function createRequest({
  name,
  method,
  path: reqPath,
  auth = null, // null means inherit collection bearer, "none" means noauth, or custom auth
  body = null, // { mode: 'raw'|'formdata', raw: '...', formdata: [...] }
  queryParams = [],
  pathVariables = {},
  headers = [],
  description = "",
  testScript = null,
}) {
  const req = {
    name,
    request: {
      method: method.toUpperCase(),
      header: [],
      url: createUrl(reqPath, queryParams, pathVariables),
      description,
    },
  };

  // Auth
  if (auth === "none") {
    req.request.auth = { type: "noauth" };
  } else if (auth && typeof auth === "object") {
    req.request.auth = auth;
  }

  // Body & Headers
  if (body) {
    if (body.mode === "raw") {
      req.request.header.push({
        key: "Content-Type",
        value: "application/json",
        type: "text",
      });
      req.request.body = {
        mode: "raw",
        raw: typeof body.raw === "object" ? JSON.stringify(body.raw, null, 2) : body.raw,
        options: {
          raw: {
            language: "json",
          },
        },
      };
    } else if (body.mode === "formdata") {
      req.request.body = {
        mode: "formdata",
        formdata: body.formdata || [],
      };
    }
  }

  // Extra headers
  if (headers && headers.length > 0) {
    headers.forEach((h) => req.request.header.push(h));
  }

  // Test scripts
  if (testScript) {
    req.event = [
      {
        listen: "test",
        script: {
          type: "text/javascript",
          exec: Array.isArray(testScript) ? testScript : testScript.split("\n"),
        },
      },
    ];
  }

  return req;
}

// Test script for login/auth
const authSaveTokenScript = [
  "if (pm.response.code === 200 || pm.response.code === 201) {",
  "    var res = pm.response.json();",
  "    if (res.accessToken) {",
  "        pm.collectionVariables.set('token', res.accessToken);",
  "        console.log('Saved token to collectionVariables');",
  "    }",
  "    if (res.refreshToken) {",
  "        pm.collectionVariables.set('refreshToken', res.refreshToken);",
  "        console.log('Saved refreshToken to collectionVariables');",
  "    }",
  "    if (res.user && (res.user.id || res.user._id)) {",
  "        pm.collectionVariables.set('userId', res.user.id || res.user._id);",
  "        if (res.user.organizationId) {",
  "            pm.collectionVariables.set('organizationId', res.user.organizationId);",
  "        }",
  "        console.log('Saved userId to collectionVariables');",
  "    }",
  "    pm.test('Status code is 200/201', function () {",
  "        pm.expect(pm.response.code).to.be.oneOf([200, 201]);",
  "    });",
  "}",
];

// Test script for simple 200/201 check
const standardSuccessScript = [
  "pm.test('Successful response', function () {",
  "    pm.expect(pm.response.code).to.be.oneOf([200, 201, 204]);",
  "});",
];

// Construct the folders and requests
export function buildCollection() {
  const collection = {
    info: {
      _postman_id: "testq-backend-api-collection-v2-complete",
      name: "TestQ Platform Backend API",
      description:
        "Comprehensive Postman collection for TestQ Backend (28 modules, ~232 endpoints) including full auth lifecycle, questions, exams, test-series, AI interview, SEB, proctoring, analytics, subscriptions, and organizations.",
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    auth: {
      type: "bearer",
      bearer: [
        {
          key: "token",
          value: "{{token}}",
          type: "string",
        },
      ],
    },
    variable: [
      { key: "baseUrl", value: "http://localhost:5000", type: "string" },
      { key: "token", value: "", type: "string" },
      { key: "refreshToken", value: "", type: "string" },
      { key: "userId", value: "6724a1b2c3d4e5f6a7b8c9d0", type: "string" },
      { key: "studentId", value: "6724a1b2c3d4e5f6a7b8c9d1", type: "string" },
      { key: "organizationId", value: "6724a1b2c3d4e5f6a7b8c9d2", type: "string" },
      { key: "orgId", value: "6724a1b2c3d4e5f6a7b8c9d2", type: "string" },
      { key: "subjectId", value: "6724a1b2c3d4e5f6a7b8c9d3", type: "string" },
      { key: "topicId", value: "6724a1b2c3d4e5f6a7b8c9d4", type: "string" },
      { key: "questionId", value: "6724a1b2c3d4e5f6a7b8c9d5", type: "string" },
      { key: "batchId", value: "6724a1b2c3d4e5f6a7b8c9d6", type: "string" },
      { key: "testId", value: "6724a1b2c3d4e5f6a7b8c9d7", type: "string" },
      { key: "seriesId", value: "6724a1b2c3d4e5f6a7b8c9d8", type: "string" },
      { key: "attemptId", value: "6724a1b2c3d4e5f6a7b8c9d9", type: "string" },
      { key: "sessionId", value: "6724a1b2c3d4e5f6a7b8c9da", type: "string" },
      { key: "interviewSessionId", value: "6724a1b2c3d4e5f6a7b8c9db", type: "string" },
      { key: "interviewShareToken", value: "sample-share-token-12345", type: "string" },
      { key: "audioHash", value: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", type: "string" },
      { key: "roomCode", value: "IQ-99824", type: "string" },
      { key: "companyId", value: "6724a1b2c3d4e5f6a7b8c9dc", type: "string" },
      { key: "companySlug", value: "google", type: "string" },
      { key: "trackId", value: "6724a1b2c3d4e5f6a7b8c9dd", type: "string" },
      { key: "planId", value: "6724a1b2c3d4e5f6a7b8c9de", type: "string" },
      { key: "featureId", value: "6724a1b2c3d4e5f6a7b8c9df", type: "string" },
      { key: "roleId", value: "6724a1b2c3d4e5f6a7b8c9e0", type: "string" },
      { key: "notificationId", value: "6724a1b2c3d4e5f6a7b8c9e1", type: "string" },
      { key: "supportTicketId", value: "6724a1b2c3d4e5f6a7b8c9e2", type: "string" },
      { key: "contactId", value: "6724a1b2c3d4e5f6a7b8c9e3", type: "string" },
      { key: "newsId", value: "6724a1b2c3d4e5f6a7b8c9e4", type: "string" },
      { key: "id", value: "6724a1b2c3d4e5f6a7b8c9d0", type: "string" },
    ],
    item: [],
  };

  // 00. System & Health
  collection.item.push({
    name: "00. System & Health",
    description: "API Health and root ping endpoints",
    item: [
      createRequest({
        name: "Root Server Status",
        method: "GET",
        path: "/",
        auth: "none",
        description: "Returns 'API is running...' check.",
      }),
      createRequest({
        name: "API Health Check",
        method: "GET",
        path: "/api",
        auth: "none",
        description: "Returns API JSON status: { message: 'API is running' }.",
      }),
    ],
  });

  // 01. Authentication & Authorization
  collection.item.push({
    name: "01. Authentication & Authorization",
    description: "User registration, login, token refresh, password resets, and SSO flows.",
    item: [
      createRequest({
        name: "Login",
        method: "POST",
        path: "/api/auth/login",
        auth: "none",
        body: {
          mode: "raw",
          raw: {
            email: "user@example.com",
            password: "Password123!",
          },
        },
        testScript: authSaveTokenScript,
        description: "Authenticates user credentials and automatically captures access and refresh tokens into {{token}} and {{refreshToken}} variables.",
      }),
      createRequest({
        name: "Register",
        method: "POST",
        path: "/api/auth/register",
        auth: "none",
        body: {
          mode: "raw",
          raw: {
            firstName: "John",
            lastName: "Doe",
            email: "john.doe@example.com",
            password: "Password123!",
            role: "STUDENT",
            phone: "+1234567890",
            organizationId: null,
            education: {
              qualification: "B.Tech",
              stream: "Computer Science",
              passingYear: "2025",
              college: "National Institute of Technology",
            },
          },
        },
        testScript: authSaveTokenScript,
        description: "Registers a new user account (STUDENT, ORGANIZATION). Automatically saves auth tokens on success.",
      }),
      createRequest({
        name: "Check User Exists",
        method: "POST",
        path: "/api/auth/check-user",
        auth: "none",
        body: {
          mode: "raw",
          raw: {
            email: "user@example.com",
            phone: "+1234567890",
          },
        },
        description: "Checks whether a given email or phone number is already registered.",
      }),
      createRequest({
        name: "Refresh Token",
        method: "POST",
        path: "/api/auth/refresh-token",
        auth: "none",
        body: {
          mode: "raw",
          raw: {
            refreshToken: "{{refreshToken}}",
          },
        },
        testScript: authSaveTokenScript,
        description: "Exchanges a valid refresh token for a fresh access token and refreshes {{token}} variable.",
      }),
      createRequest({
        name: "Get Current User Profile (Me)",
        method: "GET",
        path: "/api/auth/me",
        description: "Fetches profile, role, organization details, and permissions of the currently authenticated user.",
      }),
      createRequest({
        name: "Update Profile",
        method: "PUT",
        path: "/api/auth/profile",
        body: {
          mode: "raw",
          raw: {
            firstName: "John",
            lastName: "Doe",
            phone: "+1987654321",
            education: {
              qualification: "B.Tech",
              stream: "Computer Science",
              passingYear: "2025",
              college: "IIT Bombay",
            },
          },
        },
        description: "Updates user basic details, contact info, and education info.",
      }),
      createRequest({
        name: "Forgot Password (Send OTP)",
        method: "POST",
        path: "/api/auth/forgot-password",
        auth: "none",
        body: {
          mode: "raw",
          raw: {
            email: "user@example.com",
          },
        },
        description: "Sends a password reset OTP to the specified registered email.",
      }),
      createRequest({
        name: "Verify Reset OTP",
        method: "POST",
        path: "/api/auth/verify-reset-otp",
        auth: "none",
        body: {
          mode: "raw",
          raw: {
            email: "user@example.com",
            otp: "123456",
          },
        },
        description: "Verifies the reset OTP received by the user via email.",
      }),
      createRequest({
        name: "Reset Password",
        method: "POST",
        path: "/api/auth/reset-password",
        auth: "none",
        body: {
          mode: "raw",
          raw: {
            email: "user@example.com",
            otp: "123456",
            newPassword: "NewPassword123!",
          },
        },
        description: "Resets the account password using the verified OTP.",
      }),
      createRequest({
        name: "Set Password (First-Time / Social Accounts)",
        method: "POST",
        path: "/api/auth/set-password",
        body: {
          mode: "raw",
          raw: {
            currentPassword: "",
            newPassword: "NewSecurePassword123!",
          },
        },
        description: "Sets or updates password for logged-in users who registered via social sign-in or initial invite.",
      }),
      createRequest({
        name: "Firebase Social Auth",
        method: "POST",
        path: "/api/auth/firebase",
        auth: "none",
        body: {
          mode: "raw",
          raw: {
            idToken: "FIREBASE_ID_TOKEN_HERE",
          },
        },
        testScript: authSaveTokenScript,
        description: "Exchanges a Google/Firebase ID token for a TestQ session access token.",
      }),
      createRequest({
        name: "GitHub OAuth Initiate",
        method: "GET",
        path: "/api/auth/github",
        auth: "none",
        description: "Redirects user to GitHub OAuth login page.",
      }),
      createRequest({
        name: "GitHub OAuth Callback",
        method: "GET",
        path: "/api/auth/github/callback",
        auth: "none",
        queryParams: [
          { key: "code", value: "GITHUB_CODE_HERE", description: "Authorization code returned by GitHub" },
        ],
        description: "OAuth callback endpoint handled by backend to finish GitHub authentication.",
      }),
      createRequest({
        name: "SSO Launch Ticket (Mints Ticket for External Tool)",
        method: "POST",
        path: "/api/auth/sso/launch",
        description: "Generates a single-use SSO launch ticket for external integrated applications (e.g., Resume Builder).",
      }),
      createRequest({
        name: "SSO Verify Ticket (Server-to-Server)",
        method: "POST",
        path: "/api/auth/sso/verify",
        auth: "none",
        headers: [
          { key: "X-Service-Api-Key", value: "SERVICE_SECRET_API_KEY", type: "text" },
        ],
        body: {
          mode: "raw",
          raw: {
            ticket: "SSO_TICKET_STRING",
          },
        },
        description: "External satellite backend verifies a single-use SSO ticket using its X-Service-Api-Key header.",
      }),
      createRequest({
        name: "SSO Verify Credentials Direct",
        method: "POST",
        path: "/api/auth/sso/verify-credentials",
        auth: "none",
        body: {
          mode: "raw",
          raw: {
            email: "student@example.com",
            password: "Password123!",
            organizationCode: "ORG-101",
          },
        },
        description: "Direct credential verification for integrated satellite apps with organization mapping.",
      }),
      createRequest({
        name: "Exchange Launch Token (Exam Browser Claim)",
        method: "POST",
        path: "/api/auth/exchange-launch-token",
        auth: "none",
        body: {
          mode: "raw",
          raw: {
            launchToken: "ONE_TIME_LAUNCH_TOKEN",
          },
        },
        testScript: authSaveTokenScript,
        description: "Redeems a single-use exam-browser launch token for a full session token.",
      }),
      createRequest({
        name: "Logout",
        method: "POST",
        path: "/api/auth/logout",
        body: {
          mode: "raw",
          raw: {
            refreshToken: "{{refreshToken}}",
          },
        },
        description: "Invalidates the refresh token and clears session cookies.",
      }),
      createRequest({
        name: "Admin Route Access Test",
        method: "GET",
        path: "/api/auth/admin",
        description: "Sanity check endpoint testing IQPATH_ADMIN role permissions.",
      }),
    ],
  });

  // 02. Users & Organizations
  collection.item.push({
    name: "02. Users & Organizations",
    description: "Management of student accounts, organizations, bulk CSV/Excel imports, and user records.",
    item: [
      createRequest({
        name: "List Students",
        method: "GET",
        path: "/api/users/students",
        queryParams: [
          { key: "page", value: "1", description: "Page number" },
          { key: "limit", value: "10", description: "Items per page" },
          { key: "search", value: "", description: "Search by name or email" },
          { key: "qualification", value: "", description: "Filter by qualification" },
          { key: "stream", value: "", description: "Filter by stream" },
          { key: "passingYear", value: "", description: "Filter by graduation year" },
          { key: "college", value: "", description: "Filter by college name" },
        ],
        description: "Lists students for the organization or platform admin with pagination and filtering.",
      }),
      createRequest({
        name: "Get Student Filter Options",
        method: "GET",
        path: "/api/users/students/filter-options",
        description: "Returns distinct qualifications, streams, passing years, and colleges present across students.",
      }),
      createRequest({
        name: "Create Student",
        method: "POST",
        path: "/api/users/students",
        body: {
          mode: "raw",
          raw: {
            firstName: "Alice",
            lastName: "Smith",
            email: "alice.smith@university.edu",
            password: "TempPassword123!",
            organizationId: "{{organizationId}}",
            phone: "+1987654321",
            education: {
              qualification: "B.Tech",
              stream: "Electronics",
              passingYear: "2026",
              college: "State Engineering College",
            },
          },
        },
        description: "Creates a student under the specified organization and dispatches welcome email.",
      }),
      createRequest({
        name: "Get Student By ID",
        method: "GET",
        path: "/api/users/students/:id",
        pathVariables: { id: "{{studentId}}" },
        description: "Fetches full profile, test activity history, and attempt statistics for a student.",
      }),
      createRequest({
        name: "Update Student",
        method: "PUT",
        path: "/api/users/students/:id",
        pathVariables: { id: "{{studentId}}" },
        body: {
          mode: "raw",
          raw: {
            firstName: "Alice",
            lastName: "Johnson",
            phone: "+1122334455",
            status: "ACTIVE",
            education: {
              qualification: "B.Tech",
              stream: "Computer Science",
              passingYear: "2026",
              college: "State Engineering College",
            },
          },
        },
        description: "Updates student profile details.",
      }),
      createRequest({
        name: "Delete Student",
        method: "DELETE",
        path: "/api/users/students/:id",
        pathVariables: { id: "{{studentId}}" },
        description: "Soft-deletes a student record.",
      }),
      createRequest({
        name: "List Organizations (Admin)",
        method: "GET",
        path: "/api/users/organizations",
        queryParams: [
          { key: "page", value: "1", description: "Page number" },
          { key: "limit", value: "10", description: "Items per page" },
          { key: "search", value: "", description: "Search query" },
        ],
        description: "Lists all registered organizations (Admin only).",
      }),
      createRequest({
        name: "Create Organization (Admin)",
        method: "POST",
        path: "/api/users/organizations",
        body: {
          mode: "raw",
          raw: {
            name: "Apex University",
            email: "admin@apexuniv.edu",
            password: "OrgPassword123!",
            phone: "+1800123456",
            code: "APEX-01",
            address: {
              street: "100 Campus Drive",
              city: "New York",
              state: "NY",
              country: "USA",
              postalCode: "10001",
            },
          },
        },
        description: "Provisions a new Organization user and corresponding organization profile record.",
      }),
      createRequest({
        name: "Get Organization By ID",
        method: "GET",
        path: "/api/users/organizations/:id",
        pathVariables: { id: "{{organizationId}}" },
        description: "Fetches details of an organization including student count and test metrics.",
      }),
      createRequest({
        name: "Update Organization",
        method: "PUT",
        path: "/api/users/organizations/:id",
        pathVariables: { id: "{{organizationId}}" },
        body: {
          mode: "raw",
          raw: {
            name: "Apex Institute of Technology",
            phone: "+1800999888",
          },
        },
        description: "Updates organization details.",
      }),
      createRequest({
        name: "Delete Organization",
        method: "DELETE",
        path: "/api/users/organizations/:id",
        pathVariables: { id: "{{organizationId}}" },
        description: "Soft-deletes an organization and associated accounts.",
      }),
      createRequest({
        name: "Bulk Upload Students (Excel)",
        method: "POST",
        path: "/api/users/bulk-upload",
        body: {
          mode: "formdata",
          formdata: [
            {
              key: "file",
              type: "file",
              description: "Excel (.xlsx) file containing students list",
            },
          ],
        },
        description: "Bulk imports students into an organization from an Excel sheet.",
      }),
      createRequest({
        name: "Download Bulk User Template",
        method: "GET",
        path: "/api/users/bulk-import/template",
        description: "Downloads the standardized Excel template for bulk student creation.",
      }),
      createRequest({
        name: "List All Users (Generic)",
        method: "GET",
        path: "/api/users",
        queryParams: [
          { key: "page", value: "1" },
          { key: "limit", value: "10" },
          { key: "role", value: "STUDENT", description: "STUDENT | ORGANIZATION | IQPATH_ADMIN" },
        ],
        description: "Generic user listing across all roles.",
      }),
      createRequest({
        name: "Create User (Generic)",
        method: "POST",
        path: "/api/users",
        body: {
          mode: "raw",
          raw: {
            firstName: "Staff",
            lastName: "Member",
            email: "staff@example.com",
            password: "SecurePassword123!",
            role: "ORGANIZATION",
          },
        },
        description: "Direct user creation endpoint.",
      }),
      createRequest({
        name: "Get User By ID",
        method: "GET",
        path: "/api/users/:id",
        pathVariables: { id: "{{userId}}" },
        description: "Retrieves any user by Mongo _id.",
      }),
      createRequest({
        name: "Update User",
        method: "PUT",
        path: "/api/users/:id",
        pathVariables: { id: "{{userId}}" },
        body: {
          mode: "raw",
          raw: {
            firstName: "UpdatedName",
            status: "ACTIVE",
          },
        },
        description: "Updates any user record by ID.",
      }),
      createRequest({
        name: "Delete User",
        method: "DELETE",
        path: "/api/users/:id",
        pathVariables: { id: "{{userId}}" },
        description: "Soft deletes user record.",
      }),
    ],
  });

  // 03. Questions & Templates
  collection.item.push({
    name: "03. Questions & Templates",
    description: "Question Bank management, manual creation, bulk Excel imports, image attachments, and downloads.",
    item: [
      createRequest({
        name: "Create Question Manually",
        method: "POST",
        path: "/api/questions/createManual",
        body: {
          mode: "raw",
          raw: {
            subjectId: "{{subjectId}}",
            topicId: "{{topicId}}",
            questionText: "Which data structure uses LIFO (Last In First Out)?",
            type: "MCQ",
            options: ["Queue", "Stack", "Array", "Linked List"],
            correctAnswer: "Stack",
            difficulty: "EASY",
            imageUrl: "",
            companyIds: ["{{companyId}}"],
          },
        },
        description: "Creates an individual MCQ or TRUE_FALSE question in the Question Bank.",
      }),
      createRequest({
        name: "Update Question",
        method: "PUT",
        path: "/api/questions/update/:id",
        pathVariables: { id: "{{questionId}}" },
        body: {
          mode: "raw",
          raw: {
            questionText: "Which data structure operates on a Last In First Out (LIFO) principle?",
            options: ["Queue", "Stack", "Binary Tree", "Heap"],
            correctAnswer: "Stack",
            difficulty: "MEDIUM",
          },
        },
        description: "Updates an existing question by ID.",
      }),
      createRequest({
        name: "Delete Question",
        method: "DELETE",
        path: "/api/questions/delete/:id",
        pathVariables: { id: "{{questionId}}" },
        description: "Deletes a question from the question bank.",
      }),
      createRequest({
        name: "Upload Questions Excel",
        method: "POST",
        path: "/api/questions/upload-excel",
        body: {
          mode: "formdata",
          formdata: [
            {
              key: "file",
              type: "file",
              description: "Excel (.xlsx) file containing multiple questions",
            },
            {
              key: "subjectId",
              value: "{{subjectId}}",
              type: "text",
            },
            {
              key: "topicId",
              value: "{{topicId}}",
              type: "text",
            },
          ],
        },
        description: "Uploads an Excel file containing questions to create a new batch.",
      }),
      createRequest({
        name: "Upload Question Image",
        method: "POST",
        path: "/api/questions/upload-image",
        body: {
          mode: "formdata",
          formdata: [
            {
              key: "image",
              type: "file",
              description: "Image file (JPEG/PNG/WEBP)",
            },
          ],
        },
        description: "Uploads a diagram or photo to Cloudinary and returns imageUrl for attaching to questions.",
      }),
      createRequest({
        name: "Get My Excel Batches",
        method: "GET",
        path: "/api/questions/excel-batches/my",
        description: "Lists all question batch uploads created by the authenticated user.",
      }),
      createRequest({
        name: "Get Questions in Excel Batch",
        method: "GET",
        path: "/api/questions/excel-batches/:batchId/questions",
        pathVariables: { batchId: "{{batchId}}" },
        description: "Retrieves questions uploaded under a specific Excel batch ID.",
      }),
      createRequest({
        name: "Get All Questions",
        method: "GET",
        path: "/api/questions/getAllQuestion",
        queryParams: [
          { key: "page", value: "1" },
          { key: "limit", value: "20" },
          { key: "search", value: "" },
          { key: "subjectId", value: "{{subjectId}}" },
          { key: "topicId", value: "{{topicId}}" },
          { key: "difficulty", value: "EASY" },
          { key: "companyId", value: "{{companyId}}" },
        ],
        description: "Lists questions from the Question Bank with pagination and filters.",
      }),
      createRequest({
        name: "Get Question By ID",
        method: "GET",
        path: "/api/questions/getQuestionById/:questionId",
        pathVariables: { questionId: "{{questionId}}" },
        description: "Retrieves question details by question ID.",
      }),
      createRequest({
        name: "Get Questions By User",
        method: "GET",
        path: "/api/questions/getQuestionsByUser/:userId",
        pathVariables: { userId: "{{userId}}" },
        description: "Retrieves all questions created by a specific user.",
      }),
      createRequest({
        name: "Get Questions By Subject",
        method: "GET",
        path: "/api/questions/getQuestionsBySubject/:subjectId",
        pathVariables: { subjectId: "{{subjectId}}" },
        description: "Retrieves all questions categorized under a subject.",
      }),
      createRequest({
        name: "Get Questions By Topic",
        method: "GET",
        path: "/api/questions/getQuestionsByTopic/:topicId",
        pathVariables: { topicId: "{{topicId}}" },
        description: "Retrieves all questions categorized under a specific topic.",
      }),
      createRequest({
        name: "Download Question Excel Template",
        method: "GET",
        path: "/api/questions/download-template",
        description: "Downloads the standardized template spreadsheet for bulk question creation.",
      }),
    ],
  });

  // 04. Subject & Topic Management
  collection.item.push({
    name: "04. Subject & Topic Management",
    description: "Hierarchical classification of subjects and topics for test categorization.",
    item: [
      createRequest({
        name: "Create Subject",
        method: "POST",
        path: "/api/subject-topic/subjects",
        body: {
          mode: "raw",
          raw: {
            name: "Data Structures & Algorithms",
            description: "Fundamental DSA concepts and coding challenges",
            icon: "https://example.com/icons/dsa.png",
          },
        },
        description: "Creates a new subject entity.",
      }),
      createRequest({
        name: "Get All Subjects",
        method: "GET",
        path: "/api/subject-topic/subjects",
        description: "Lists all available subjects across the platform.",
      }),
      createRequest({
        name: "Get My Subjects",
        method: "GET",
        path: "/api/subject-topic/subjects/me",
        description: "Lists subjects created by or assigned to the current user/org.",
      }),
      createRequest({
        name: "Get Subject By ID",
        method: "GET",
        path: "/api/subject-topic/subjects/:id",
        pathVariables: { id: "{{subjectId}}" },
        description: "Retrieves subject details by subject ID.",
      }),
      createRequest({
        name: "Update Subject",
        method: "PUT",
        path: "/api/subject-topic/subjects/:id",
        pathVariables: { id: "{{subjectId}}" },
        body: {
          mode: "raw",
          raw: {
            name: "Advanced Data Structures & Algorithms",
            description: "Advanced Trees, Graphs, and Dynamic Programming",
          },
        },
        description: "Updates an existing subject.",
      }),
      createRequest({
        name: "Delete Subject",
        method: "DELETE",
        path: "/api/subject-topic/subjects/:id",
        pathVariables: { id: "{{subjectId}}" },
        description: "Deletes a subject.",
      }),
      createRequest({
        name: "Create Topic",
        method: "POST",
        path: "/api/subject-topic/topics",
        body: {
          mode: "raw",
          raw: {
            name: "Binary Search Trees",
            subjectId: "{{subjectId}}",
            description: "BST insertion, deletion, and balancing",
            icon: "https://example.com/icons/tree.png",
          },
        },
        description: "Creates a topic nested under a subject.",
      }),
      createRequest({
        name: "Get All Topics",
        method: "GET",
        path: "/api/subject-topic/topics",
        description: "Lists all topics across all subjects.",
      }),
      createRequest({
        name: "Get My Topics",
        method: "GET",
        path: "/api/subject-topic/topics/me",
        description: "Lists topics created by the authenticated user.",
      }),
      createRequest({
        name: "Get Topics By Subject ID",
        method: "GET",
        path: "/api/subject-topic/subjects/:subjectId/topics",
        pathVariables: { subjectId: "{{subjectId}}" },
        description: "Retrieves all topics linked to a given subject.",
      }),
      createRequest({
        name: "Get Topic By ID",
        method: "GET",
        path: "/api/subject-topic/topics/:id",
        pathVariables: { id: "{{topicId}}" },
        description: "Retrieves a topic by its ID.",
      }),
      createRequest({
        name: "Update Topic",
        method: "PUT",
        path: "/api/subject-topic/topics/:id",
        pathVariables: { id: "{{topicId}}" },
        body: {
          mode: "raw",
          raw: {
            name: "AVL & Red-Black Trees",
            description: "Self-balancing binary search trees",
          },
        },
        description: "Updates a topic's properties.",
      }),
      createRequest({
        name: "Delete Topic",
        method: "DELETE",
        path: "/api/subject-topic/topics/:id",
        pathVariables: { id: "{{topicId}}" },
        description: "Deletes a topic.",
      }),
    ],
  });

  // 05. Test Management
  collection.item.push({
    name: "05. Test Management",
    description: "Creation, scheduling, publishing, assignment lifecycle, and configuration of tests.",
    item: [
      createRequest({
        name: "Create Test",
        method: "POST",
        path: "/api/test/tests",
        body: {
          mode: "raw",
          raw: {
            title: "Data Structures Diagnostic Exam",
            description: "Covers Arrays, Stacks, Queues, and Trees",
            visibility: "PUBLIC",
            totalQuestions: 10,
            questionSource: "SUBJECT_TOPIC",
            subjectIds: ["{{subjectId}}"],
            topicIds: ["{{topicId}}"],
            difficulty: ["EASY", "MEDIUM"],
            type: ["MCQ"],
            duration: 30,
            totalMarks: 100,
            marksPerQuestion: 10,
            negativeMarkingPercentage: 25,
            maxAttempts: 1,
            scheduleType: "IMMEDIATE",
            isPublished: false,
          },
        },
        description: "Creates a new test specification.",
      }),
      createRequest({
        name: "Get My Tests",
        method: "GET",
        path: "/api/test/tests/my",
        queryParams: [
          { key: "page", value: "1" },
          { key: "limit", value: "10" },
          { key: "status", value: "ACTIVE", description: "ACTIVE | UPCOMING | COMPLETED | DRAFT" },
        ],
        description: "Retrieves tests created by the authenticated teacher/admin/org.",
      }),
      createRequest({
        name: "Get Assigned Tests (Student Portal)",
        method: "GET",
        path: "/api/test/assigned",
        queryParams: [
          { key: "status", value: "ACTIVE", description: "ACTIVE | UPCOMING | COMPLETED" },
        ],
        description: "Lists tests published and assigned to the logged-in student.",
      }),
      createRequest({
        name: "Publish Test",
        method: "PATCH",
        path: "/api/test/tests/:id/publish",
        pathVariables: { id: "{{testId}}" },
        body: {
          mode: "raw",
          raw: {
            isPublished: true,
          },
        },
        description: "Publishes a test so candidates can see and take it.",
      }),
      createRequest({
        name: "Get Test By ID",
        method: "GET",
        path: "/api/test/tests/:id",
        pathVariables: { id: "{{testId}}" },
        description: "Fetches test configuration, timing, and question count.",
      }),
      createRequest({
        name: "Update Test",
        method: "PUT",
        path: "/api/test/tests/:id",
        pathVariables: { id: "{{testId}}" },
        body: {
          mode: "raw",
          raw: {
            title: "Updated Diagnostic Exam Title",
            duration: 45,
            totalMarks: 100,
          },
        },
        description: "Updates an unpublished or editable test.",
      }),
      createRequest({
        name: "Delete Test",
        method: "DELETE",
        path: "/api/test/tests/:id",
        pathVariables: { id: "{{testId}}" },
        description: "Deletes a test.",
      }),
      createRequest({
        name: "Get Test Stats",
        method: "GET",
        path: "/api/test/tests/:id/stats",
        pathVariables: { id: "{{testId}}" },
        description: "Returns candidate count, average score, pass percentage for a test.",
      }),
      createRequest({
        name: "Accept Test Assignment",
        method: "POST",
        path: "/api/test/tests/:id/accept",
        pathVariables: { id: "{{testId}}" },
        description: "Candidate accepts an assigned test invitation.",
      }),
      createRequest({
        name: "Decline Test Assignment",
        method: "POST",
        path: "/api/test/tests/:id/decline",
        pathVariables: { id: "{{testId}}" },
        description: "Candidate declines an assigned test.",
      }),
      createRequest({
        name: "Mark Test Pending",
        method: "POST",
        path: "/api/test/tests/:id/pending",
        pathVariables: { id: "{{testId}}" },
        description: "Marks an assigned test as pending decision.",
      }),
      createRequest({
        name: "Hide Test Assignment",
        method: "POST",
        path: "/api/test/tests/:id/hide",
        pathVariables: { id: "{{testId}}" },
        description: "Hides an assigned test card from student dashboard.",
      }),
      createRequest({
        name: "Start Test Assignment",
        method: "POST",
        path: "/api/test/tests/:id/start",
        pathVariables: { id: "{{testId}}" },
        description: "Records student launch action on the assigned test.",
      }),
      createRequest({
        name: "List Tests (All Filterable)",
        method: "GET",
        path: "/api/test",
        queryParams: [
          { key: "page", value: "1" },
          { key: "limit", value: "10" },
          { key: "search", value: "" },
        ],
        description: "Admin/Org overview of all tests.",
      }),
    ],
  });

  // 06. Test Series
  collection.item.push({
    name: "06. Test Series",
    description: "Bundled multi-exam curriculums, mock packages, and track series.",
    item: [
      createRequest({
        name: "Create Test Series",
        method: "POST",
        path: "/api/test-series",
        body: {
          mode: "raw",
          raw: {
            title: "Campus Placement Mock Series 2025",
            description: "5 Comprehensive Mocks for Tech and Aptitude",
            visibility: "PUBLIC",
            tests: ["{{testId}}"],
          },
        },
        description: "Creates a new test series container.",
      }),
      createRequest({
        name: "List Test Series",
        method: "GET",
        path: "/api/test-series",
        queryParams: [
          { key: "page", value: "1" },
          { key: "limit", value: "10" },
        ],
        description: "Lists all available test series.",
      }),
      createRequest({
        name: "Get Test Series By ID",
        method: "GET",
        path: "/api/test-series/:id",
        pathVariables: { id: "{{seriesId}}" },
        description: "Fetches details of a series and its member tests.",
      }),
      createRequest({
        name: "Update Test Series",
        method: "PUT",
        path: "/api/test-series/:id",
        pathVariables: { id: "{{seriesId}}" },
        body: {
          mode: "raw",
          raw: {
            title: "Campus Placement Mock Series (Updated)",
            description: "Updated description and syllabus",
          },
        },
        description: "Updates test series meta information.",
      }),
      createRequest({
        name: "Launch / Schedule Test Series",
        method: "PATCH",
        path: "/api/test-series/:id/launch",
        pathVariables: { id: "{{seriesId}}" },
        body: {
          mode: "raw",
          raw: {
            scheduleType: "FIXED",
            startTime: "2026-11-15T09:00:00.000Z",
            endTime: "2026-11-30T18:00:00.000Z",
          },
        },
        description: "Launches and schedules a series.",
      }),
      createRequest({
        name: "Add Tests to Series",
        method: "POST",
        path: "/api/test-series/:id/tests",
        pathVariables: { id: "{{seriesId}}" },
        body: {
          mode: "raw",
          raw: {
            testIds: ["{{testId}}"],
          },
        },
        description: "Appends tests to an existing test series.",
      }),
      createRequest({
        name: "Get Test Series Stats",
        method: "GET",
        path: "/api/test-series/:id/stats",
        pathVariables: { id: "{{seriesId}}" },
        description: "Aggregated participant and pass/fail metrics across tests in the series.",
      }),
      createRequest({
        name: "Accept Series Assignment",
        method: "POST",
        path: "/api/test-series/:id/accept",
        pathVariables: { id: "{{seriesId}}" },
        description: "Candidate accepts series assignment.",
      }),
      createRequest({
        name: "Decline Series Assignment",
        method: "POST",
        path: "/api/test-series/:id/decline",
        pathVariables: { id: "{{seriesId}}" },
        description: "Candidate declines series assignment.",
      }),
      createRequest({
        name: "Pending Series Assignment",
        method: "POST",
        path: "/api/test-series/:id/pending",
        pathVariables: { id: "{{seriesId}}" },
        description: "Marks series assignment as pending.",
      }),
      createRequest({
        name: "Hide Series Assignment",
        method: "POST",
        path: "/api/test-series/:id/hide",
        pathVariables: { id: "{{seriesId}}" },
        description: "Hides series card from candidate's assigned feed.",
      }),
      createRequest({
        name: "Delete Test Series",
        method: "DELETE",
        path: "/api/test-series/:id",
        pathVariables: { id: "{{seriesId}}" },
        description: "Deletes a test series.",
      }),
    ],
  });

  // 07. Test Attempts & Exam Engine
  collection.item.push({
    name: "07. Test Attempts & Exam Engine",
    description: "Live exam taking: starting attempts, incremental answer saving, submission, timer enforcement, and manual evaluation.",
    item: [
      createRequest({
        name: "Start Test Attempt",
        method: "POST",
        path: "/api/test-attempts/starttest/:testId",
        pathVariables: { testId: "{{testId}}" },
        description: "Starts a timed test attempt. Returns attempt ID and exam questions without correct answers.",
      }),
      createRequest({
        name: "Save Answer Incremental",
        method: "POST",
        path: "/api/test-attempts/saveanswer/:attemptId",
        pathVariables: { attemptId: "{{attemptId}}" },
        body: {
          mode: "raw",
          raw: {
            questionId: "{{questionId}}",
            selectedOption: "Stack",
            timeTakenSeconds: 42,
          },
        },
        description: "Auto-saves candidate answer during exam. Enforces backend attempt timer.",
      }),
      createRequest({
        name: "Submit Test Attempt",
        method: "POST",
        path: "/api/test-attempts/submitattempt/:attemptId",
        pathVariables: { attemptId: "{{attemptId}}" },
        description: "Final submission of the exam attempt. Triggers automated grading.",
      }),
      createRequest({
        name: "Get Current Attempt State",
        method: "GET",
        path: "/api/test-attempts/getattempt/:attemptId",
        pathVariables: { attemptId: "{{attemptId}}" },
        description: "Retrieves live attempt timer, question index, and saved answers for exam reload/resume.",
      }),
      createRequest({
        name: "Get Attempt Result",
        method: "GET",
        path: "/api/test-attempts/getattemptresult/:attemptId",
        pathVariables: { attemptId: "{{attemptId}}" },
        description: "Fetches finalized test score, percentile, and breakdown.",
      }),
      createRequest({
        name: "Get Evaluation Status",
        method: "GET",
        path: "/api/test-attempts/evaluation-status/:attemptId",
        pathVariables: { attemptId: "{{attemptId}}" },
        description: "Polls evaluation status (PENDING, EVALUATING, COMPLETED).",
      }),
      createRequest({
        name: "Manual Evaluate Attempt (Teacher / Admin)",
        method: "POST",
        path: "/api/test-attempts/manualevaluate/:attemptId",
        pathVariables: { attemptId: "{{attemptId}}" },
        body: {
          mode: "raw",
          raw: {
            grades: [
              {
                questionId: "{{questionId}}",
                marksAwarded: 10,
                feedback: "Well explained step by step.",
              },
            ],
          },
        },
        description: "Teacher/admin manually awards marks for subjective or disputed questions.",
      }),
      createRequest({
        name: "Update Cheating / Flagged Status",
        method: "PUT",
        path: "/api/test-attempts/update-cheating-status/:attemptId",
        pathVariables: { attemptId: "{{attemptId}}" },
        body: {
          mode: "raw",
          raw: {
            isCheating: true,
            cheatingReason: "Multiple faces detected and tab switched 5 times",
          },
        },
        description: "Flags an attempt for malpractice or proctor violation.",
      }),
      createRequest({
        name: "Check My Attempt For Test",
        method: "GET",
        path: "/api/test-attempts/my-attempt/:testId",
        pathVariables: { testId: "{{testId}}" },
        description: "Checks whether current student already completed an attempt for this test.",
      }),
    ],
  });

  // 08. Results & Detailed Analytics
  collection.item.push({
    name: "08. Results & Detailed Analytics",
    description: "Post-exam deep dives, question-by-question breakdown, and student score history.",
    item: [
      createRequest({
        name: "Get My Results (Student)",
        method: "GET",
        path: "/api/results/students/me/results",
        queryParams: [
          { key: "page", value: "1" },
          { key: "limit", value: "10" },
        ],
        description: "Lists all historical completed test results for logged-in student.",
      }),
      createRequest({
        name: "Get Detailed Attempt Analysis",
        method: "GET",
        path: "/api/results/:attemptId/detailed-analysis",
        pathVariables: { attemptId: "{{attemptId}}" },
        description: "Deep analytics for an attempt: accuracy, speed, weak topics, and full question answers with explanations.",
      }),
    ],
  });

  // 09. Test Statistics
  collection.item.push({
    name: "09. Test Statistics",
    description: "Aggregated statistical performance and question discrimination metrics.",
    item: [
      createRequest({
        name: "Get Test Statistics",
        method: "GET",
        path: "/api/analytics/analytics/tests/:testId",
        pathVariables: { testId: "{{testId}}" },
        description: "Returns mean, median, standard deviation, and question difficulty curves (Org & Admin only).",
      }),
    ],
  });

  // 10. Dashboard Analytics
  collection.item.push({
    name: "10. Dashboard Analytics",
    description: "Role-tailored aggregated dashboards for students, teachers, organizations, and platform admins.",
    item: [
      createRequest({
        name: "Student Dashboard Summary",
        method: "GET",
        path: "/api/dashboard/student",
        description: "Returns upcoming tests, active series, recent scores, and strength/weakness summary for student.",
      }),
      createRequest({
        name: "Admin Dashboard Summary",
        method: "GET",
        path: "/api/dashboard/admin",
        description: "Returns platform-wide metrics: active users, total organizations, tests created, and cloud health.",
      }),
      createRequest({
        name: "Organization Dashboard Summary",
        method: "GET",
        path: "/api/dashboard/organization",
        description: "Returns organization metrics: enrolled students, assigned exams, completion rate, and top performers.",
      }),
      createRequest({
        name: "Dashboard Telemetry & Cache Health",
        method: "GET",
        path: "/api/dashboard/telemetry",
        description: "Performance metrics, cache hit ratios, and latency telemetries for dashboard queries.",
      }),
    ],
  });

  // 11. Organization Analytics
  collection.item.push({
    name: "11. Organization Analytics",
    description: "Multi-tenant organization metrics and batch progress tracking.",
    item: [
      createRequest({
        name: "List Organizations (Analytics)",
        method: "GET",
        path: "/api/organizations",
        description: "Lists organizations for analytics drill-down.",
      }),
      createRequest({
        name: "Create Organization Profile",
        method: "POST",
        path: "/api/organizations",
        body: {
          mode: "raw",
          raw: {
            name: "Vanguard Tech Academy",
            email: "contact@vanguardtech.edu",
            phone: "+18005550199",
          },
        },
        description: "Provisions new organization profile entity.",
      }),
      createRequest({
        name: "Get Organization Analytics By Org ID",
        method: "GET",
        path: "/api/organizations/organization/:orgId",
        pathVariables: { orgId: "{{orgId}}" },
        description: "Retrieves complete analytics report for an organization.",
      }),
    ],
  });

  // 12. Admin Analytics
  collection.item.push({
    name: "12. Admin Analytics",
    description: "Platform-wide macro analytics.",
    item: [
      createRequest({
        name: "Platform Macro Analytics",
        method: "GET",
        path: "/api/admin/platform",
        description: "Aggregates platform growth, subscription tiers, test attempt volumes, and user activity across all organizations.",
      }),
    ],
  });

  // 13. Time-Based Trends
  collection.item.push({
    name: "13. Time-Based Trends",
    description: "Chronological trend graphs and time-series analytics.",
    item: [
      createRequest({
        name: "Get Performance Trends",
        method: "GET",
        path: "/api/trends/analytics/trends",
        queryParams: [
          { key: "period", value: "30d", description: "7d | 30d | 90d | 1y" },
          { key: "metric", value: "scores", description: "scores | attempts | completion_rate" },
        ],
        description: "Returns chronological trend arrays suitable for chart rendering.",
      }),
    ],
  });

  // 14. Reports (Student, Org, Platform)
  collection.item.push({
    name: "14. Reports",
    description: "Exportable and filterable student, organization, and platform audit reports.",
    item: [
      createRequest({
        name: "Student Results Report",
        method: "GET",
        path: "/api/reports/student/results",
        queryParams: [
          { key: "format", value: "json", description: "json | csv" },
          { key: "startDate", value: "2026-01-01" },
          { key: "endDate", value: "2026-12-31" },
        ],
        description: "Detailed report of student results across all taken assessments.",
      }),
      createRequest({
        name: "Organization Report",
        method: "GET",
        path: "/api/reports/organization/:orgId",
        pathVariables: { orgId: "{{orgId}}" },
        queryParams: [
          { key: "format", value: "json", description: "json | csv" },
        ],
        description: "Comprehensive performance and enrollment report for an organization.",
      }),
      createRequest({
        name: "Platform Comprehensive Report",
        method: "GET",
        path: "/api/reports/platform",
        queryParams: [
          { key: "format", value: "json", description: "json | csv" },
        ],
        description: "Platform-wide exportable activity and operational report (Admin only).",
      }),
    ],
  });

  // 15. Leaderboards
  collection.item.push({
    name: "15. Leaderboards",
    description: "Rankings, percentiles, and top performer standings.",
    item: [
      createRequest({
        name: "Test Leaderboard",
        method: "GET",
        path: "/api/leaderboard/test/:testId",
        pathVariables: { testId: "{{testId}}" },
        queryParams: [
          { key: "limit", value: "50" },
        ],
        description: "Ranks students by score and time taken for a specific test.",
      }),
      createRequest({
        name: "Test Series Leaderboard",
        method: "GET",
        path: "/api/leaderboard/series/:seriesId",
        pathVariables: { seriesId: "{{seriesId}}" },
        queryParams: [
          { key: "limit", value: "50" },
        ],
        description: "Ranks cumulative scores across all tests in a test series.",
      }),
    ],
  });

  // 16. Notifications
  collection.item.push({
    name: "16. Notifications",
    description: "In-app notifications, announcements, unread counts, and read status markers.",
    item: [
      createRequest({
        name: "List Notifications",
        method: "GET",
        path: "/api/notifications",
        queryParams: [
          { key: "page", value: "1" },
          { key: "limit", value: "20" },
          { key: "unreadOnly", value: "false" },
        ],
        description: "Fetches user notifications feed.",
      }),
      createRequest({
        name: "Create Notification (Admin / System)",
        method: "POST",
        path: "/api/notifications",
        body: {
          mode: "raw",
          raw: {
            title: "Scheduled Maintenance Window",
            message: "TestQ backend will undergo 15 minutes of routine maintenance tonight at 02:00 AM UTC.",
            recipientRole: "STUDENT",
            type: "SYSTEM_ALERT",
          },
        },
        description: "Creates and dispatches a notification.",
      }),
      createRequest({
        name: "Mark Single Notification As Read",
        method: "PATCH",
        path: "/api/notifications/:id/read",
        pathVariables: { id: "{{notificationId}}" },
        description: "Marks a specific notification as read.",
      }),
      createRequest({
        name: "Mark All Notifications As Read",
        method: "PATCH",
        path: "/api/notifications/mark-all-read",
        description: "Marks all unread notifications for the user as read.",
      }),
      createRequest({
        name: "Delete Notification",
        method: "DELETE",
        path: "/api/notifications/:id",
        pathVariables: { id: "{{notificationId}}" },
        description: "Deletes a notification item.",
      }),
      createRequest({
        name: "Delete All Notifications",
        method: "DELETE",
        path: "/api/notifications/all",
        description: "Clears all notifications for the current user.",
      }),
    ],
  });

  // 17. Help & Support
  collection.item.push({
    name: "17. Help & Support",
    description: "Support ticket management for technical assistance.",
    item: [
      createRequest({
        name: "Create Support Ticket",
        method: "POST",
        path: "/api/help-support",
        body: {
          mode: "raw",
          raw: {
            subject: "Webcam stream disconnected during attempt",
            category: "PROCTORING",
            message: "My video stream failed at question 4 due to network jitter.",
            priority: "HIGH",
          },
        },
        description: "Submits a support ticket.",
      }),
      createRequest({
        name: "List Support Tickets",
        method: "GET",
        path: "/api/help-support",
        queryParams: [
          { key: "status", value: "OPEN", description: "OPEN | RESOLVED | PENDING" },
        ],
        description: "Lists support tickets.",
      }),
      createRequest({
        name: "Resolve Support Ticket",
        method: "PATCH",
        path: "/api/help-support/:id/resolve",
        pathVariables: { id: "{{supportTicketId}}" },
        body: {
          mode: "raw",
          raw: {
            resolutionNotes: "Issue examined. Retake granted for test attempt.",
          },
        },
        description: "Resolves a support ticket (Admin only).",
      }),
    ],
  });

  // 18. Contact Us
  collection.item.push({
    name: "18. Contact Us",
    description: "Public contact inquiries and enterprise sales leads.",
    item: [
      createRequest({
        name: "Submit Contact Message",
        method: "POST",
        path: "/api/contact-us",
        auth: "none",
        body: {
          mode: "raw",
          raw: {
            name: "Marcus Vance",
            email: "marcus@enterprise.org",
            phone: "+1555019283",
            company: "Vance Global",
            message: "We would like a demo for enterprise student licensing.",
          },
        },
        description: "Submits contact us form inquiry.",
      }),
      createRequest({
        name: "List Contact Inquiries (Admin)",
        method: "GET",
        path: "/api/contact-us",
        description: "Lists inquiries submitted via the contact form.",
      }),
      createRequest({
        name: "Delete Contact Inquiry",
        method: "DELETE",
        path: "/api/contact-us/:id",
        pathVariables: { id: "{{contactId}}" },
        description: "Deletes a contact message record.",
      }),
    ],
  });

  // 19. IQ Room (Live Multiplayer Quiz)
  collection.item.push({
    name: "19. IQ Room (Multiplayer Quiz)",
    description: "Live synchronous multiplayer battle rooms with real-time Socket.io support.",
    item: [
      createRequest({
        name: "Create IQ Room",
        method: "POST",
        path: "/api/iq-room/create",
        body: {
          mode: "raw",
          raw: {
            name: "Rapid Fire Algorithms Battle",
            description: "15 minute quick quiz for top coders",
            testId: "{{testId}}",
            maxParticipants: 50,
            durationMinutes: 15,
            startTime: "2026-11-20T10:00:00.000Z",
            endTime: "2026-11-20T10:15:00.000Z",
          },
        },
        description: "Provisions an IQ Room and generates an entry roomCode (e.g. IQ-99824).",
      }),
      createRequest({
        name: "Join IQ Room",
        method: "POST",
        path: "/api/iq-room/join",
        body: {
          mode: "raw",
          raw: {
            roomCode: "{{roomCode}}",
          },
        },
        description: "Enrolls candidate into an active IQ room using its room code.",
      }),
      createRequest({
        name: "Get IQ Room History",
        method: "GET",
        path: "/api/iq-room/history",
        description: "Retrieves past IQ rooms joined or created by user.",
      }),
      createRequest({
        name: "Get IQ Room Details",
        method: "GET",
        path: "/api/iq-room/:roomCode",
        pathVariables: { roomCode: "{{roomCode}}" },
        description: "Fetches live status and participants in the IQ room.",
      }),
      createRequest({
        name: "Start IQ Room Battle",
        method: "POST",
        path: "/api/iq-room/:roomCode/start",
        pathVariables: { roomCode: "{{roomCode}}" },
        description: "Creator triggers the live quiz countdown for all joined participants.",
      }),
      createRequest({
        name: "Get IQ Room Live Leaderboard",
        method: "GET",
        path: "/api/iq-room/:roomCode/leaderboard",
        pathVariables: { roomCode: "{{roomCode}}" },
        description: "Returns live scores and ranks for the room.",
      }),
      createRequest({
        name: "Get My IQ Room Result",
        method: "GET",
        path: "/api/iq-room/:roomCode/my-result",
        pathVariables: { roomCode: "{{roomCode}}" },
        description: "Fetches user's individual score and rank in this IQ room battle.",
      }),
    ],
  });

  // 20. Subscriptions, Plans & Billing
  collection.item.push({
    name: "20. Subscriptions & Billing",
    description: "Subscription plans, feature gating, Razorpay checkout, webhooks, and admin role/plan configuration.",
    item: [
      createRequest({
        name: "Get My Active Subscription",
        method: "GET",
        path: "/api/subscriptions/me",
        description: "Returns currently active plan, features, limits, and expiration date.",
      }),
      createRequest({
        name: "Get Available Plans For My Role",
        method: "GET",
        path: "/api/subscriptions/my-available-plans",
        description: "Lists upgrade plans available for user's role (STUDENT or ORGANIZATION).",
      }),
      createRequest({
        name: "Get All Public Plans",
        method: "GET",
        path: "/api/subscriptions/plans",
        description: "Public catalog of subscription plans and feature comparisons.",
      }),
      createRequest({
        name: "Create Checkout Order (Razorpay)",
        method: "POST",
        path: "/api/subscriptions/checkout/order",
        body: {
          mode: "raw",
          raw: {
            planId: "{{planId}}",
            currency: "INR",
          },
        },
        description: "Initiates a Razorpay payment order and returns order_id for frontend SDK.",
      }),
      createRequest({
        name: "Verify Checkout Payment",
        method: "POST",
        path: "/api/subscriptions/checkout/verify",
        body: {
          mode: "raw",
          raw: {
            razorpay_order_id: "order_1234567890",
            razorpay_payment_id: "pay_1234567890",
            razorpay_signature: "RAZORPAY_HEX_SIGNATURE",
            planId: "{{planId}}",
          },
        },
        description: "Verifies payment signature and activates the upgraded subscription.",
      }),
      createRequest({
        name: "Direct Plan Upgrade (Fallback / Admin)",
        method: "POST",
        path: "/api/subscriptions/upgrade",
        body: {
          mode: "raw",
          raw: {
            planId: "{{planId}}",
          },
        },
        description: "Direct upgrade endpoint when supported.",
      }),
      createRequest({
        name: "Razorpay Webhook (Server-to-Server)",
        method: "POST",
        path: "/api/subscriptions/webhook/razorpay",
        auth: "none",
        headers: [
          { key: "X-Razorpay-Signature", value: "HMAC_SHA256_WEBHOOK_SIGNATURE", type: "text" },
        ],
        body: {
          mode: "raw",
          raw: {
            event: "payment.captured",
            payload: {
              payment: {
                entity: {
                  id: "pay_1234567890",
                  amount: 99900,
                  currency: "INR",
                  status: "captured",
                  notes: {
                    userId: "{{userId}}",
                    planId: "{{planId}}",
                  },
                },
              },
            },
          },
        },
        description: "Razorpay webhook endpoint verified via HMAC signature.",
      }),
      createRequest({
        name: "Assign User Plan (Admin / Org)",
        method: "PATCH",
        path: "/api/subscriptions/users/:userId/plan",
        pathVariables: { userId: "{{userId}}" },
        body: {
          mode: "raw",
          raw: {
            planId: "{{planId}}",
          },
        },
        description: "Assigns a custom or sponsored subscription plan to a student.",
      }),
      createRequest({
        name: "List Subscription Roles (Admin)",
        method: "GET",
        path: "/api/subscriptions/admin/roles",
        description: "Lists all roles in the subscription RBAC engine.",
      }),
      createRequest({
        name: "Create Subscription Role (Admin)",
        method: "POST",
        path: "/api/subscriptions/admin/roles",
        body: {
          mode: "raw",
          raw: {
            name: "ENTERPRISE_ORG",
            description: "Custom role for large educational universities",
          },
        },
        description: "Provisions a subscription role.",
      }),
      createRequest({
        name: "Update Subscription Role",
        method: "PUT",
        path: "/api/subscriptions/admin/roles/:id",
        pathVariables: { id: "{{roleId}}" },
        body: {
          mode: "raw",
          raw: {
            name: "ENTERPRISE_UNIVERSITY",
            description: "Updated description",
          },
        },
        description: "Updates a subscription role.",
      }),
      createRequest({
        name: "Delete Subscription Role",
        method: "DELETE",
        path: "/api/subscriptions/admin/roles/:id",
        pathVariables: { id: "{{roleId}}" },
        description: "Deletes a role from subscription system.",
      }),
      createRequest({
        name: "List Features (Admin)",
        method: "GET",
        path: "/api/subscriptions/admin/features",
        description: "Lists all platform feature flags and entitlements.",
      }),
      createRequest({
        name: "Create Feature (Admin)",
        method: "POST",
        path: "/api/subscriptions/admin/features",
        body: {
          mode: "raw",
          raw: {
            code: "RESUME_ANALYZER",
            name: "AI Resume Analysis",
            description: "Allows candidates to run deep LLM resume scoring",
          },
        },
        description: "Registers a new feature flag.",
      }),
      createRequest({
        name: "Update Feature",
        method: "PUT",
        path: "/api/subscriptions/admin/features/:id",
        pathVariables: { id: "{{featureId}}" },
        body: {
          mode: "raw",
          raw: {
            name: "Advanced AI Resume Scoring",
          },
        },
        description: "Updates a feature flag definition.",
      }),
      createRequest({
        name: "Delete Feature",
        method: "DELETE",
        path: "/api/subscriptions/admin/features/:id",
        pathVariables: { id: "{{featureId}}" },
        description: "Deletes a feature flag.",
      }),
      createRequest({
        name: "List Subscription Plans (Admin)",
        method: "GET",
        path: "/api/subscriptions/admin/plans",
        description: "Lists all subscription plans with prices and tier configurations.",
      }),
      createRequest({
        name: "Create Subscription Plan (Admin)",
        method: "POST",
        path: "/api/subscriptions/admin/plans",
        body: {
          mode: "raw",
          raw: {
            name: "Pro Student Yearly",
            role: "STUDENT",
            price: 1999,
            billingPeriod: "YEARLY",
            features: [
              { code: "QUESTION_BANK", enabled: true, limit: 1000 },
              { code: "AI_INTERVIEW", enabled: true, limit: 20 },
            ],
          },
        },
        description: "Creates a new billing plan.",
      }),
      createRequest({
        name: "Update Subscription Plan",
        method: "PUT",
        path: "/api/subscriptions/admin/plans/:id",
        pathVariables: { id: "{{planId}}" },
        body: {
          mode: "raw",
          raw: {
            name: "Pro Student Plus",
            price: 2499,
          },
        },
        description: "Updates plan details.",
      }),
      createRequest({
        name: "Delete Subscription Plan",
        method: "DELETE",
        path: "/api/subscriptions/admin/plans/:id",
        pathVariables: { id: "{{planId}}" },
        description: "Deletes a subscription plan.",
      }),
      createRequest({
        name: "Get Plan Features",
        method: "GET",
        path: "/api/subscriptions/admin/plans/:planId/features",
        pathVariables: { planId: "{{planId}}" },
        description: "Retrieves features and quota limits tied to a specific plan.",
      }),
      createRequest({
        name: "Bulk Update Plan Features",
        method: "PUT",
        path: "/api/subscriptions/admin/plans/:planId/features",
        pathVariables: { planId: "{{planId}}" },
        body: {
          mode: "raw",
          raw: {
            features: [
              { featureId: "{{featureId}}", enabled: true, limit: 50 },
            ],
          },
        },
        description: "Bulk updates features mapped to a plan.",
      }),
      createRequest({
        name: "Update Single Plan Feature",
        method: "PUT",
        path: "/api/subscriptions/admin/plans/:planId/features/:featureId",
        pathVariables: { planId: "{{planId}}", featureId: "{{featureId}}" },
        body: {
          mode: "raw",
          raw: {
            enabled: true,
            limit: 100,
          },
        },
        description: "Updates single feature enablement and quota on a plan.",
      }),
    ],
  });

  // 21. News & Updates
  collection.item.push({
    name: "21. News & Updates",
    description: "Announcements, changelog entries, and platform notices.",
    item: [
      createRequest({
        name: "List News & Updates",
        method: "GET",
        path: "/api/news-updates",
        description: "Lists news updates published on the platform.",
      }),
      createRequest({
        name: "Create News Item (Admin)",
        method: "POST",
        path: "/api/news-updates",
        body: {
          mode: "raw",
          raw: {
            title: "Safe Exam Browser 3.0 Released",
            content: "We have upgraded our anti-cheat engine to integrate seamlessly with the latest SEB release.",
            category: "RELEASE",
          },
        },
        description: "Publishes a new update announcement.",
      }),
      createRequest({
        name: "Delete News Item (Admin)",
        method: "DELETE",
        path: "/api/news-updates/:id",
        pathVariables: { id: "{{newsId}}" },
        description: "Deletes a news item.",
      }),
    ],
  });

  // 22. Safe Exam Browser (SEB)
  collection.item.push({
    name: "22. Safe Exam Browser (SEB)",
    description: "Electron/SEB lockdown client integration, session claiming, heartbeats, and proctoring event telemetry.",
    item: [
      createRequest({
        name: "Create Lockdown Session (Portal)",
        method: "POST",
        path: "/api/exam-browser/session",
        body: {
          mode: "raw",
          raw: {
            testId: "{{testId}}",
            browserConfig: {
              allowClipboard: false,
              enforceKiosk: true,
            },
          },
        },
        description: "Student portal requests a new secure lockdown exam session token.",
      }),
      createRequest({
        name: "Claim Session (Electron Client)",
        method: "POST",
        path: "/api/exam-browser/session/claim",
        auth: {
          type: "bearer",
          bearer: [{ key: "token", value: "{{sessionId}}", type: "string" }],
        },
        body: {
          mode: "raw",
          raw: {
            clientVersion: "1.4.2",
            os: "Windows 11",
            hardwareHash: "HW-9988-AA77",
          },
        },
        description: "Electron application claims session using Bearer <sessionId>.",
      }),
      createRequest({
        name: "Lockdown Client Heartbeat",
        method: "POST",
        path: "/api/exam-browser/heartbeat",
        auth: {
          type: "bearer",
          bearer: [{ key: "token", value: "{{sessionId}}", type: "string" }],
        },
        body: {
          mode: "raw",
          raw: {
            timestamp: Date.now(),
            activeProcessesCount: 42,
          },
        },
        description: "Periodic heartbeat sent by Electron app every 15-30s during active exam.",
      }),
      createRequest({
        name: "Log Security Event (Violation)",
        method: "POST",
        path: "/api/exam-browser/security-event",
        auth: {
          type: "bearer",
          bearer: [{ key: "token", value: "{{sessionId}}", type: "string" }],
        },
        body: {
          mode: "raw",
          raw: {
            type: "WINDOW_BLUR",
            severity: "HIGH",
            details: "User attempted Alt+Tab to switch active window",
            timestamp: Date.now(),
          },
        },
        description: "Logs proctoring violation from the client.",
      }),
      createRequest({
        name: "Submit Lockdown Exam Session",
        method: "POST",
        path: "/api/exam-browser/session/submit",
        auth: {
          type: "bearer",
          bearer: [{ key: "token", value: "{{sessionId}}", type: "string" }],
        },
        description: "Submits and marks lockdown session complete.",
      }),
      createRequest({
        name: "Get My Current Session Info",
        method: "GET",
        path: "/api/exam-browser/session/me",
        auth: {
          type: "bearer",
          bearer: [{ key: "token", value: "{{sessionId}}", type: "string" }],
        },
        description: "Returns session state and config for the active bearer sessionId.",
      }),
      createRequest({
        name: "Get Session Record By ID (Admin / Portal)",
        method: "GET",
        path: "/api/exam-browser/session/:id",
        pathVariables: { id: "{{sessionId}}" },
        description: "Audit examination session by Mongo ID (JWT auth).",
      }),
      createRequest({
        name: "Terminate Session (Admin)",
        method: "POST",
        path: "/api/exam-browser/session/:id/terminate",
        pathVariables: { id: "{{sessionId}}" },
        body: {
          mode: "raw",
          raw: {
            reason: "Severe malpractice detected by proctor",
          },
        },
        description: "Terminates an exam session forcefully.",
      }),
    ],
  });

  // 23. Companies
  collection.item.push({
    name: "23. Companies",
    description: "Company directories, hiring partners, company profiles, and logos.",
    item: [
      createRequest({
        name: "List All Companies",
        method: "GET",
        path: "/api/companies",
        queryParams: [
          { key: "page", value: "1" },
          { key: "limit", value: "20" },
          { key: "search", value: "" },
        ],
        description: "Lists hiring partner companies.",
      }),
      createRequest({
        name: "Get Company By Slug",
        method: "GET",
        path: "/api/companies/slug/:slug",
        pathVariables: { slug: "{{companySlug}}" },
        description: "Retrieves company profile by unique slug (e.g. google, microsoft, amazon).",
      }),
      createRequest({
        name: "Get Company By ID",
        method: "GET",
        path: "/api/companies/:id",
        pathVariables: { id: "{{companyId}}" },
        description: "Retrieves company details by Mongo ID.",
      }),
      createRequest({
        name: "Upload Company Logo",
        method: "POST",
        path: "/api/companies/upload-logo",
        body: {
          mode: "formdata",
          formdata: [
            {
              key: "logo",
              type: "file",
              description: "Company logo image file (PNG/SVG/WEBP)",
            },
          ],
        },
        description: "Uploads company logo image to Cloudinary (Admin only).",
      }),
      createRequest({
        name: "Create Company (Admin)",
        method: "POST",
        path: "/api/companies",
        body: {
          mode: "raw",
          raw: {
            name: "Google",
            slug: "google",
            description: "Multinational technology company focusing on search, AI, cloud, and hardware.",
            website: "https://about.google",
            logo: "https://example.com/logos/google.png",
            industry: "Technology",
          },
        },
        description: "Registers a new company in the platform (Admin only).",
      }),
      createRequest({
        name: "Update Company (Admin)",
        method: "PUT",
        path: "/api/companies/:id",
        pathVariables: { id: "{{companyId}}" },
        body: {
          mode: "raw",
          raw: {
            description: "Updated overview of company profile.",
          },
        },
        description: "Updates an existing company profile.",
      }),
      createRequest({
        name: "Delete Company (Admin)",
        method: "DELETE",
        path: "/api/companies/:id",
        pathVariables: { id: "{{companyId}}" },
        description: "Deletes a company record.",
      }),
    ],
  });

  // 24. Company Exams & Tracks
  collection.item.push({
    name: "24. Company Exams & Tracks",
    description: "Company-specific recruitment assessment tracks, rounds, interviews, and progress lifecycle.",
    item: [
      createRequest({
        name: "List Exam Companies",
        method: "GET",
        path: "/api/company-exams/companies",
        description: "Lists companies having recruitment tracks and practice assessments.",
      }),
      createRequest({
        name: "Get Company Tracks",
        method: "GET",
        path: "/api/company-exams/company/:slug/tracks",
        pathVariables: { slug: "{{companySlug}}" },
        description: "Returns hiring tracks for a company (e.g., SDE-1, Data Analyst, Cloud Engineer).",
      }),
      createRequest({
        name: "Start Track Attempt",
        method: "POST",
        path: "/api/company-exams/tracks/:trackId/start",
        pathVariables: { trackId: "{{trackId}}" },
        description: "Initiates candidate progress for a specific company recruitment track.",
      }),
      createRequest({
        name: "Get Current Track Attempt",
        method: "GET",
        path: "/api/company-exams/tracks/:trackId/attempt",
        pathVariables: { trackId: "{{trackId}}" },
        description: "Retrieves active track attempt and cleared/pending rounds.",
      }),
      createRequest({
        name: "Get Track Attempt By ID",
        method: "GET",
        path: "/api/company-exams/attempts/:attemptId",
        pathVariables: { attemptId: "{{attemptId}}" },
        description: "Retrieves specific company track attempt result by ID.",
      }),
      createRequest({
        name: "Retake Company Track",
        method: "POST",
        path: "/api/company-exams/tracks/:trackId/retake",
        pathVariables: { trackId: "{{trackId}}" },
        description: "Resets candidate's track progress to start a fresh attempt.",
      }),
      createRequest({
        name: "Launch Interview Round (Direct)",
        method: "POST",
        path: "/api/company-exams/tracks/:trackId/interview/launch",
        pathVariables: { trackId: "{{trackId}}" },
        body: {
          mode: "formdata",
          formdata: [
            {
              key: "resume",
              type: "file",
              description: "Optional PDF resume to contextualize technical interview questions",
            },
          ],
        },
        description: "Launches the AI Interview round for the recruitment track.",
      }),
      createRequest({
        name: "Launch Specific Interview Round By Order",
        method: "POST",
        path: "/api/company-exams/tracks/:trackId/rounds/:roundOrder/interview/launch",
        pathVariables: { trackId: "{{trackId}}", roundOrder: "2" },
        body: {
          mode: "formdata",
          formdata: [
            {
              key: "resume",
              type: "file",
              description: "Optional PDF resume",
            },
          ],
        },
        description: "Launches an AI interview configured for a specific round order.",
      }),
      createRequest({
        name: "Get Company Exam Results",
        method: "GET",
        path: "/api/company-exams/results",
        description: "Lists past company track attempt results for student.",
      }),
      createRequest({
        name: "Get Admin Company Track Analytics",
        method: "GET",
        path: "/api/company-exams/admin/analytics",
        description: "Macro funnel analytics across company track rounds (Admin/Org).",
      }),
    ],
  });

  // 25. AI Interview & Speech Engine
  collection.item.push({
    name: "25. AI Interview & Speech Engine",
    description: "Autonomous LLM-driven technical interviews, speech recognition, speech generation, and candidate evaluation.",
    item: [
      createRequest({
        name: "Create Custom AI Interview Session",
        method: "POST",
        path: "/api/ai-interview/custom",
        body: {
          mode: "raw",
          raw: {
            role: "Backend Engineer",
            experienceLevel: "MID_LEVEL",
            topics: ["Node.js", "MongoDB", "System Design"],
            difficulty: "MEDIUM",
            numberOfQuestions: 5,
            enableAudio: true,
          },
        },
        description: "Configures and initializes a new custom technical interview session.",
      }),
      createRequest({
        name: "Create AI Interview Session (Alias)",
        method: "POST",
        path: "/api/ai-interview/sessions",
        body: {
          mode: "raw",
          raw: {
            role: "Frontend Engineer",
            experienceLevel: "SENIOR",
            topics: ["React", "Performance", "CSS Architecture"],
            difficulty: "HARD",
            numberOfQuestions: 5,
          },
        },
        description: "Alternative RESTful endpoint to create interview sessions.",
      }),
      createRequest({
        name: "Create AI Interview With Resume",
        method: "POST",
        path: "/api/ai-interview/resume",
        body: {
          mode: "formdata",
          formdata: [
            {
              key: "resume",
              type: "file",
              description: "PDF or DOCX candidate resume",
            },
            {
              key: "role",
              value: "Full Stack Engineer",
              type: "text",
            },
          ],
        },
        description: "Uploads resume and initializes tailored interview based on candidate's projects.",
      }),
      createRequest({
        name: "Standalone Resume Upload & Parse",
        method: "POST",
        path: "/api/ai-interview/resume/upload",
        body: {
          mode: "formdata",
          formdata: [
            {
              key: "resume",
              type: "file",
              description: "PDF resume to parse",
            },
          ],
        },
        description: "Parses candidate skills, experience, and projects without immediately starting interview.",
      }),
      createRequest({
        name: "Get Interview Recommendations",
        method: "POST",
        path: "/api/ai-interview/recommendation",
        body: {
          mode: "raw",
          raw: {
            targetRole: "Cloud Architect",
          },
        },
        description: "Returns suggested topics and preparation plan.",
      }),
      createRequest({
        name: "Start Interview Session",
        method: "POST",
        path: "/api/ai-interview/sessions/:id/start",
        pathVariables: { id: "{{interviewSessionId}}" },
        description: "Starts the interview and generates the first AI interview question.",
      }),
      createRequest({
        name: "Submit Candidate Answer (Plural)",
        method: "POST",
        path: "/api/ai-interview/sessions/:id/answers",
        pathVariables: { id: "{{interviewSessionId}}" },
        body: {
          mode: "raw",
          raw: {
            answer: "In Node.js, the event loop handles non-blocking I/O operations through libuv. When async operations complete, their callbacks enter the task queue.",
            timeTakenSeconds: 65,
          },
        },
        description: "Submits candidate's answer for active question turn (Plural alias /answers).",
      }),
      createRequest({
        name: "Submit Candidate Answer (Singular)",
        method: "POST",
        path: "/api/ai-interview/sessions/:id/answer",
        pathVariables: { id: "{{interviewSessionId}}" },
        body: {
          mode: "raw",
          raw: {
            answer: "In Node.js, the event loop handles non-blocking I/O operations through libuv. When async operations complete, their callbacks enter the task queue.",
            timeTakenSeconds: 65,
          },
        },
        description: "Submits candidate's answer for active question turn (Singular alias /answer).",
      }),
      createRequest({
        name: "Submit Answer & Progress Next (Fast Pipeline)",
        method: "POST",
        path: "/api/ai-interview/sessions/:id/submit-and-next",
        pathVariables: { id: "{{interviewSessionId}}" },
        body: {
          mode: "raw",
          raw: {
            answer: "Indexing in MongoDB creates B-trees to speed up queries at the expense of write throughput.",
            timeTakenSeconds: 45,
          },
        },
        description: "Submits candidate answer and immediately receives next question in a single round-trip.",
      }),
      createRequest({
        name: "Analyze Answer Turn",
        method: "POST",
        path: "/api/ai-interview/sessions/:id/analyze-answer",
        pathVariables: { id: "{{interviewSessionId}}" },
        body: {
          mode: "raw",
          raw: {
            turnId: "664fa8291234567890abcdef",
          },
        },
        description: "Triggers AI scoring and breakdown of the last submitted answer.",
      }),
      createRequest({
        name: "Generate Next Question Action",
        method: "POST",
        path: "/api/ai-interview/sessions/:id/next",
        pathVariables: { id: "{{interviewSessionId}}" },
        description: "Advances session state to the next turn / question.",
      }),
      createRequest({
        name: "Complete Interview Early",
        method: "POST",
        path: "/api/ai-interview/sessions/:id/complete",
        pathVariables: { id: "{{interviewSessionId}}" },
        description: "Concludes the interview and compiles complete scorecard and feedback.",
      }),
      createRequest({
        name: "Get Interview Detailed Results",
        method: "GET",
        path: "/api/ai-interview/sessions/:id/details",
        pathVariables: { id: "{{interviewSessionId}}" },
        description: "Full scorecard with technical score, communication score, and turn-by-turn critiques.",
      }),
      createRequest({
        name: "Download Interview Report (PDF / Excel)",
        method: "GET",
        path: "/api/ai-interview/sessions/:id/report",
        pathVariables: { id: "{{interviewSessionId}}" },
        queryParams: [
          { key: "format", value: "pdf", description: "pdf | excel" },
        ],
        description: "Generates downloadable PDF or Excel report of candidate interview performance.",
      }),
      createRequest({
        name: "Post Proctoring Integrity Signals",
        method: "POST",
        path: "/api/ai-interview/sessions/:id/integrity-signals",
        pathVariables: { id: "{{interviewSessionId}}" },
        body: {
          mode: "raw",
          raw: {
            signals: [
              {
                type: "MULTIPLE_FACES",
                timestamp: Date.now(),
                confidence: 0.89,
              },
            ],
          },
        },
        description: "Uploads batch of proctoring events during the interview.",
      }),
      createRequest({
        name: "Get Session Integrity Signals",
        method: "GET",
        path: "/api/ai-interview/sessions/:id/integrity-signals",
        pathVariables: { id: "{{interviewSessionId}}" },
        description: "Retrieves proctoring violation logs for an interview session.",
      }),
      createRequest({
        name: "Get Question Audio URL",
        method: "GET",
        path: "/api/ai-interview/sessions/:id/question-audio",
        pathVariables: { id: "{{interviewSessionId}}" },
        description: "Returns synthesized speech URL for the interviewer's voice.",
      }),
      createRequest({
        name: "Stream Audio Direct By Hash",
        method: "GET",
        path: "/api/ai-interview/audio/stream/:audioHash",
        pathVariables: { audioHash: "{{audioHash}}" },
        auth: "none",
        description: "Direct streaming endpoint for HTML5 audio tags with Byte-Range support.",
      }),
      createRequest({
        name: "Transcribe Speech Audio",
        method: "POST",
        path: "/api/ai-interview/sessions/:id/transcribe",
        pathVariables: { id: "{{interviewSessionId}}" },
        body: {
          mode: "formdata",
          formdata: [
            {
              key: "audio",
              type: "file",
              description: "Audio recording file (WebM / WAV / MP3)",
            },
          ],
        },
        description: "Converts candidate speech audio into text transcription.",
      }),
      createRequest({
        name: "Create Shareable Interview Link",
        method: "POST",
        path: "/api/ai-interview/sessions/:id/share",
        pathVariables: { id: "{{interviewSessionId}}" },
        body: {
          mode: "raw",
          raw: {
            expiresInHours: 48,
          },
        },
        description: "Creates a one-time link allowing an external candidate to take this interview without logging in first.",
      }),
      createRequest({
        name: "Peek Shareable Link (Candidate Info)",
        method: "GET",
        path: "/api/ai-interview/join/:token",
        pathVariables: { token: "{{interviewShareToken}}" },
        auth: "none",
        description: "Fetches interview invitation details before claiming the token.",
      }),
      createRequest({
        name: "Consume Shareable Link (Launch Interview)",
        method: "POST",
        path: "/api/ai-interview/join/:token",
        pathVariables: { token: "{{interviewShareToken}}" },
        auth: "none",
        body: {
          mode: "raw",
          raw: {
            candidateName: "Robert Taylor",
            candidateEmail: "robert@example.com",
          },
        },
        description: "Consumes share token and starts candidate's session.",
      }),
      createRequest({
        name: "Revoke Shareable Link",
        method: "DELETE",
        path: "/api/ai-interview/sessions/:id/share",
        pathVariables: { id: "{{interviewSessionId}}" },
        description: "Revokes active share token.",
      }),
      createRequest({
        name: "Get Candidate Interview Dashboard",
        method: "GET",
        path: "/api/ai-interview/dashboard",
        description: "Candidate's personal interview overview, recent sessions, and improvement graph.",
      }),
      createRequest({
        name: "Get Saved Resume",
        method: "GET",
        path: "/api/ai-interview/resume",
        description: "Returns the candidate's active parsed resume profile.",
      }),
      createRequest({
        name: "Get Candidate Interview History",
        method: "GET",
        path: "/api/ai-interview/history",
        description: "Lists all historical interview sessions taken by candidate.",
      }),
      createRequest({
        name: "Get Concept Mastery History",
        method: "GET",
        path: "/api/ai-interview/concept-history",
        description: "Returns cross-interview concept breakdown and proficiency levels.",
      }),
      createRequest({
        name: "Get Interview Session State",
        method: "GET",
        path: "/api/ai-interview/sessions/:id",
        pathVariables: { id: "{{interviewSessionId}}" },
        description: "Retrieves current active state and metadata of an interview session.",
      }),
      createRequest({
        name: "Get Admin AI Interview Analytics",
        method: "GET",
        path: "/api/ai-interview/admin/analytics",
        description: "Macro AI interview usage, token consumption, and completion stats (Admin only).",
      }),
      createRequest({
        name: "Get Org Interview Overview",
        method: "GET",
        path: "/api/ai-interview/org/overview",
        description: "Organization dashboard for all student interviews.",
      }),
      createRequest({
        name: "Get Student Interviews (Org)",
        method: "GET",
        path: "/api/ai-interview/org/students/:studentId",
        pathVariables: { studentId: "{{studentId}}" },
        description: "Lists all interview attempts taken by a specific student.",
      }),
    ],
  });

  // 26. Phone & Device Detection
  collection.item.push({
    name: "26. Phone & Device Detection",
    description: "Anti-cheat image classification detecting smartphones and unauthorized materials in webcam frames.",
    item: [
      createRequest({
        name: "Detect Phone in Frame",
        method: "POST",
        path: "/api/detect-phone",
        body: {
          mode: "formdata",
          formdata: [
            {
              key: "file",
              type: "file",
              description: "Webcam screenshot frame (.jpg / .png)",
            },
          ],
        },
        description: "Detects mobile phones in candidate webcam snapshot using CV model or client safeguard.",
      }),
    ],
  });

  return collection;
}

// Generate and write file
const postmanData = buildCollection();
const outputPath = path.join(__dirname, "../postman_collection.json");
const rootWorkspacePath = "/home/developer/testQ/postman_collection.json";

fs.writeFileSync(outputPath, JSON.stringify(postmanData, null, 2), "utf-8");
fs.writeFileSync(rootWorkspacePath, JSON.stringify(postmanData, null, 2), "utf-8");

console.log("Successfully generated Postman Collection!");
console.log(`- Backend path: ${outputPath}`);
console.log(`- Workspace root: ${rootWorkspacePath}`);

// Summary stats
let totalEndpoints = 0;
postmanData.item.forEach((folder) => {
  totalEndpoints += folder.item.length;
  console.log(`  * ${folder.name}: ${folder.item.length} requests`);
});
console.log(`Total Endpoints in Collection: ${totalEndpoints}`);

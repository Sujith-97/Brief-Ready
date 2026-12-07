import type { EvaluationBriefFixture } from "./types";

export const BRIEF_B_COLLEGE: EvaluationBriefFixture = Object.freeze({
  briefId: "brief-b-college",
  projectName: "Greenfield College Academic Portal",
  briefTitle: "Brief B — College Management System",
  sourceLabel: "Campus Operations Workshop Notes",
  sourceType: "note",
  sourceText: [
    "Greenfield College — Attendance & Student Portal Notes",
    "",
    "1. Role-Based Permissions: The system must enforce role-based permissions across Admins, Faculty, and Students. Admins manage campus-wide settings, faculty can access only the course sections assigned to them, and students can view only their own profile and attendance.",
    "2. Student Records: Office staff and admins must be able to create, update, and search student records including student ID, full name, department, and enrollment status.",
    "3. Faculty Access & Attendance Entry: Faculty members need to log in, open their assigned classes, and mark daily attendance (present, absent, or late) for enrolled students.",
    "4. Attendance Reports: Faculty and department coordinators must be able to view and export attendance percentage reports filtered by course section, date range, or student.",
    "5. Attendance Corrections: Sometimes faculty need to correct an attendance entry after class if a student arrived late or was marked wrong, though the college has not decided who must approve corrections or how late edits are allowed.",
    "6. Attendance Alerts: Students whose attendance drops below expected standing need to be notified early, but we have not decided the notification mechanism or channel yet.",
  ].join("\n"),
  expectedSignals: Object.freeze({
    explicitFunctionalItems: [
      "Role-based permissions separating Admins, Faculty, and Students",
      "Student records management (create, update, search fields)",
      "Faculty access to assigned classes for daily attendance entry",
      "Attendance percentage reports with filtering and export",
    ],
    intentionalAmbiguities: [
      "Ambiguous attendance correction requirement (approval authority and edit cutoff window not decided)",
    ],
    unspecifiedDecisions: [
      "Attendance alert notification mechanism/channel and threshold",
    ],
  }),
});

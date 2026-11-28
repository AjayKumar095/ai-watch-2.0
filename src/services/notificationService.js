// Central place for every "send an email about X" call in the app. Kept
// separate from controllers so the fire-and-forget try/catch pattern (a
// mail failure must never break the request that triggered it) lives in
// one place instead of being copy-pasted per controller.
const { sendTemplateMail } = require("../plugins/mailer");
const { SemesterCertificate, StudentProfile, User, Program } = require("../models");
const logger = require("../utils/logger");

const APP_URL = process.env.APP_URL || "http://localhost:3000";

async function safeSend(args) {
  try {
    return await sendTemplateMail(args);
  } catch (err) {
    logger.warn(`Mail send failed: "${args.template}" to ${args.to}`, { template: args.template, to: args.to, error: err.message });
    return { skipped: true, error: err.message };
  }
}

// 1. Student signs up -> confirmation that the request went to their chosen teacher.
async function notifySignupReceived({ studentUser, teacherName }) {
  return safeSend({
    to: studentUser.email,
    template: "signup-received",
    data: { firstName: studentUser.firstName, teacherName },
  });
}

// 2. Teacher approves/rejects -> welcome + credentials, or a rejection note.
async function notifyApprovalDecision({ studentUser, rollNo, decision, decidedByName, note, tempPassword }) {
  if (decision === "APPROVED") {
    return safeSend({
      to: studentUser.email,
      template: "welcome",
      data: {
        firstName: studentUser.firstName,
        rollNo: rollNo || "",
        approvedBy: decidedByName,
        loginEmail: studentUser.email,
        tempPassword,
        loginUrl: `${APP_URL}/login`,
      },
    });
  }
  return safeSend({
    to: studentUser.email,
    template: "approval-decision",
    data: { firstName: studentUser.firstName, decidedBy: decidedByName, decision: decision.toLowerCase(), note: note || "" },
  });
}

// 3. Forgot password -> new temp password issued.
async function notifyPasswordReset({ user, tempPassword }) {
  return safeSend({
    to: user.email,
    template: "password-reset",
    data: { firstName: user.firstName, tempPassword, loginUrl: `${APP_URL}/login` },
  });
}

// 4. Assessment posted -> notify every enrolled student. Sent one-by-one so
// one bad address doesn't stop the rest of the batch.
async function notifyAssessmentCreated({ studentUsers, title, subjectName, mentorName, dueAt }) {
  const dueDate = new Date(dueAt).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  const results = [];
  for (const studentUser of studentUsers) {
    results.push(
      await safeSend({
        to: studentUser.email,
        template: "assessment-created",
        data: {
          firstName: studentUser.firstName,
          title,
          subjectName,
          mentorName,
          dueDate,
          loginUrl: `${APP_URL}/login`,
        },
      })
    );
  }
  return results;
}

// 5. Certificate issued -> let the student know it's ready.
async function notifyCertificateIssued(certificateId) {
  const cert = await SemesterCertificate.findByPk(certificateId, {
    include: [{ model: StudentProfile, include: [User] }, Program],
  });
  const studentUser = cert?.StudentProfile?.User;
  if (!studentUser?.email) {
    logger.warn("Certificate email skipped: student has no email", { certificateId });
    return { skipped: true, error: "no email" };
  }

  return safeSend({
    to: studentUser.email,
    template: "certificate-issued",
    data: {
      firstName: studentUser.firstName,
      semesterNumber: cert.semesterNumber,
      programName: cert.Program ? cert.Program.name : "",
      verificationCode: cert.verificationCode,
      loginUrl: `${APP_URL}/login`,
    },
  });
}

module.exports = {
  notifySignupReceived,
  notifyApprovalDecision,
  notifyPasswordReset,
  notifyAssessmentCreated,
  notifyCertificateIssued,
};

const cron = require("node-cron");
const { AuditLog } = require("../models");
const { listEligibleUncertifiedStudents, generateCertificate } = require("./certificateService");
const { notifyCertificateIssued } = require("./notificationService"); // use your file's real path/name
const logger = require("../utils/logger");

let running = false; // overlap guard: a slow run must never be started twice

async function runCertificateJob() {
  if (running) {
    logger.warn("Certificate job skipped: previous run still in progress");
    return;
  }
  running = true;
  const stats = { checked: 0, issued: 0, skipped: 0, failed: 0 };

  try {
    const eligible = await listEligibleUncertifiedStudents();
    stats.checked = eligible.length;

    for (const e of eligible) {
      const entry = {
        studentId: e.studentId,
        programId: e.programId,
        semesterNumber: e.semesterNumber,
        admissionYear: e.admissionYear,
      };

      try {
        // Returns { created: false } if a certificate already exists (duplicate skip)
        const { cert, created } = await generateCertificate(entry);

        if (!created) {
          stats.skipped++;
          continue;
        }
        stats.issued++;

        // Side effects are isolated: a failure here must not undo or stop anything.
        try {
          await AuditLog.create({
            userId: null, // system action; remove this try-block if userId is NOT NULL
            action: "AUTO_GENERATE_CERTIFICATE",
            entityType: "StudentProfile",
            entityId: entry.studentId,
            metadata: { ...entry, auto: true },
          });
        } catch (err) {
          logger.error("Auto-issue audit log failed", { ...entry, error: err.message });
        }
        try {
          await notifyCertificateIssued(cert.id);
        } catch (err) {
          logger.error("Auto-issue notification failed", { certificateId: cert.id, error: err.message });
        }
      } catch (err) {
        // Unique-index collision = someone else issued it first (e.g. admin clicked at the same moment)
        if (err.name === "SequelizeUniqueConstraintError") stats.skipped++;
        else if (err.status === 422) stats.skipped++; // no longer eligible, not an error
        else {
          stats.failed++;
          logger.error("Auto-issue failed for student", { ...entry, error: err.message });
        }
      }
    }
  } catch (err) {
    logger.error("Certificate job crashed", { error: err.message });
  } finally {
    running = false; // always release, even after a crash
    logger.info("Certificate job finished", stats);
  }
}

function startCertificateCron() {
  // every 15 minutes
  cron.schedule("*/15 * * * *", runCertificateJob, { timezone: "Asia/Kolkata" });
  logger.info("Certificate cron scheduled (every 15 min)");
}

module.exports = { startCertificateCron, runCertificateJob };

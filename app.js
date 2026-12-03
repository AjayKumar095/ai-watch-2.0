// app.js
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });

process.env.TZ = process.env.TZ || "Asia/Kolkata";

const validateEnv = require("./src/config/validateEnv");
validateEnv();

const express = require("express");
const expressLayouts = require("express-ejs-layouts");
const cookieParser = require("cookie-parser");
const morgan = require("morgan");
const session = require("express-session");
const flash = require("connect-flash");

const { attachUser } = require("./src/middleware/auth");
const logger = require("./src/utils/logger");
const authRoutes = require("./src/routes/auth");
const accountRoutes = require("./src/routes/account");
const teacherRoutes = require("./src/routes/teacher");
const studentRoutes = require("./src/routes/student");
const adminRoutes = require("./src/routes/admin");
//const { startCertificateCron } = require("./src/services/certificateCron");


const app = express();

// View engine + partial layout support (MVC: views/ holds templates,
// views/partials/ holds shared fragments included via <%- include(...) %>)
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "src", "views"));
app.use(expressLayouts);
app.set("layout", "partials/layout");

app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "public")));
app.use("/vendor/apexcharts", express.static(path.join(__dirname, "node_modules/apexcharts/dist")));

// File-logged request line, separate from morgan (which only goes to the
// console). Logged on 'finish' so the real status code is included.
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    // Static assets would drown out everything else in the log file for
    // very little value — skip them.
    if (req.path.startsWith("/css") || req.path.startsWith("/images") || req.path.startsWith("/js")) return;
    logger.info(`${req.method} ${req.originalUrl} ${res.statusCode}`, {
      method: req.method,
      path: req.originalUrl,
      status: res.statusCode,
      durationMs: Date.now() - start,
      userId: req.currentUser ? req.currentUser.id : null,
    });
  });
  next();
});

app.use(
  session({
    secret: process.env.SESSION_SECRET || "change_me",
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "strict" },
  })
);
app.use(flash());

// Populate req.currentUser / res.locals.currentUser from the JWT cookie,
// on every request, before routing.
app.use(attachUser);
// currentPath drives active-link highlighting in the sidebar.
app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  next();
});

// connect-flash messages are one-time (req.flash() clears them on read), so
// this has to run once per request, before any view renders — not inside
// individual controllers, which would clear/miss them inconsistently.
app.use((req, res, next) => {
  res.locals.flashSuccess = req.flash("success");
  res.locals.flashError = req.flash("error");
  next();
});

app.get("/", (req, res) => {
  if (!req.currentUser) return res.render("landing", { title: "Welcome" });
  const dashboard = { SUPERADMIN: "/admin/dashboard", TEACHER: "/teacher/dashboard", STUDENT: "/student/dashboard" };
  res.redirect(dashboard[req.currentUser.role] || "/login");
});

app.use("/", authRoutes);
app.use("/account", accountRoutes);
app.use("/teacher", teacherRoutes);
app.use("/student", studentRoutes);
app.use("/admin", adminRoutes);

app.use((req, res) => {
  res.status(404).render("error", { title: "Not Found", message: "That page doesn't exist." });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  logger.error(err.message || "Unhandled error", { stack: err.stack, method: req.method, path: req.originalUrl });
  // XHR-style upload endpoints (CSV import, editor image upload) expect a
  // JSON error body, not an HTML error page — the client-side JS checks
  // `data.success`/`data.error`, so an HTML response would break silently.
  if (req.path.endsWith("/upload-image")) {
    return res.status(400).json({ success: false, error: err.message || "Upload failed." });
  }
  if (err && err.message && (err.code === "LIMIT_FILE_SIZE" || /csv/i.test(err.message))) {
    return res.status(400).render("error", { title: "Upload problem", message: err.message });
  }
  res.status(500).render("error", { title: "Something went wrong", message: "An unexpected error occurred." });
});

//startCertificateCron(); // Certificate cron job

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
}

module.exports = app;

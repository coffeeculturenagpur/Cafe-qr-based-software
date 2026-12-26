const path = require('path');
const express = require('express');
const http = require('http');
const dotenv = require('dotenv');
const connectDB = require('./config/db');
const menuRoutes = require('./routes/menuRoutes');
const authRoutes = require('./routes/authRoutes');
const cafeRoutes = require('./routes/cafeRoutes');
const orderRoutes = require('./routes/orderRoutes');
const adminMenuRoutes = require('./routes/adminMenuRoutes');
const adminTableRoutes = require('./routes/adminTableRoutes');
const superAdminRoutes = require('./routes/superAdminRoutes');
const customerRoutes = require('./routes/customerRoutes');
const sessionRoutes = require('./routes/sessionRoutes');
const adminUserRoutes = require('./routes/adminUserRoutes');
const adminMediaRoutes = require('./routes/adminMediaRoutes');
const adminCafeRoutes = require('./routes/adminCafeRoutes');
const qrRoutes = require('./routes/qrRoutes');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { initSocket } = require('./realtime/socket');
const { ensureSessionId } = require('./utils/sessionIdentity');
const { initSessionStore, getSessionStoreMode } = require('./services/sessionStore');

dotenv.config({ path: path.join(__dirname, '.env') });

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});
const envOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const allowedOrigins = [
  "http://localhost:5000",
  "http://localhost:5001",
  "http://localhost:3000",
  "https://cafe-qr-based-software.onrender.com",
  "https://www.coffeeculturenagpur.com",
  "https://coffeeculturenagpur.com",
  "https://cafe-qr-based-software.vercel.app",
];

function isAllowedOrigin(origin) {
  if (!origin) return true;
  const allowed = new Set([...allowedOrigins, ...envOrigins]);
  if (allowed.has(origin)) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

app.use(
  cors({
    origin: (origin, callback) => {
      // Prefer false over Error so denied preflights still get a clean response
      // instead of a 500 that browsers report as a CORS failure.
      if (isAllowedOrigin(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    optionsSuccessStatus: 204,
  })
);
app.use(cookieParser());
app.use((req, res, next) => {
  ensureSessionId(req, res);
  next();
});
app.use(express.json({ limit: "1mb" }));

const server = http.createServer(app);
initSocket(server, { isAllowedOrigin });

// Routes
app.use('/api/menu', menuRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/cafe', cafeRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/session', sessionRoutes);
app.use('/api/admin/menu', adminMenuRoutes);
app.use('/api/admin/tables', adminTableRoutes);
app.use('/api/superadmin', superAdminRoutes);
app.use('/api/admin/users', adminUserRoutes);
app.use('/api/admin/media', adminMediaRoutes);
app.use('/api/admin/cafe', adminCafeRoutes);
app.use('/api/qr', qrRoutes);

// Health check
app.get('/healthz', (req, res) => {
  res.status(200).json({
    status: 'ok',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.get('/', (req, res) => {
  res.send('Restaurant backend running');
});

// Keep API failures JSON-shaped so the frontend never receives Express's HTML 404 page.
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ message: `API route not found: ${req.method} ${req.path}` });
  }
  return next();
});

// Global error handling middleware
app.use((err, req, res, next) => {
  console.error("Unhandled server error:", err);
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  const exposeMessage = status < 500 || process.env.NODE_ENV !== "production";
  const safeMessage = exposeMessage ? (err.message || "Request error") : "Internal Server Error";
  return res.status(status).json({ message: safeMessage });
});

const PORT = process.env.PORT || 5000;

async function bootstrap() {
  try {
    await connectDB();
    const { startDailyTableResetJob } = require('./services/tableResetService');
    const { startDailyCigaretteRolloverJob } = require('./services/cigaretteBalanceService');
    const { startDailyKitchenRolloverJob } = require('./services/kitchenStockService');
    startDailyTableResetJob();
    startDailyCigaretteRolloverJob();
    startDailyKitchenRolloverJob();
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('MongoDB connection failed:', error.message);
    process.exit(1);
  }

  try {
    const { mode } = await initSessionStore();
    // eslint-disable-next-line no-console
    console.log(`Session store initialized in ${mode} mode`);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(`Session store initialization failed, using ${getSessionStoreMode()} mode:`, error.message);
  }

  server.listen(PORT, () => console.log(`Server started on port ${PORT}`));
}

bootstrap();

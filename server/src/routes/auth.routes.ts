import { Router } from "express";
import {
  getCsrfToken,
  getMe,
  login,
  logout,
  register,
} from "../controllers/auth.controller";
import { requireAuth } from "../middleware/auth.middleware";
import { createRateLimiter } from "../middleware/rateLimiter";
import { validateBody } from "../middleware/validate";
import { loginSchema, registerSchema } from "../validators/auth.validator";

const authRouter = Router();

const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 25,
  message: "Too many authentication attempts. Please try again later.",
});

authRouter.get("/csrf", getCsrfToken);
authRouter.post(
  "/register",
  authRateLimiter,
  validateBody(registerSchema),
  register
);
authRouter.post("/login", authRateLimiter, validateBody(loginSchema), login);
authRouter.post("/logout", logout);
authRouter.get("/me", requireAuth, getMe);

export { authRouter };

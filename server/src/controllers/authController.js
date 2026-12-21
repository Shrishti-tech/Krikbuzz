const { z } = require("zod");
const asyncHandler = require("../utils/asyncHandler");
const authService = require("../services/authService");

const signupSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(80),
  email: z.string().trim().email("Enter a valid email address.").max(254),
  password: z.string().min(8, "Password must be at least 8 characters.").max(72)
});
const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(254),
  password: z.string().min(1, "Password is required.").max(72)
});

const signup = asyncHandler(async (req, res) => {
  const input = signupSchema.parse(req.body);
  const credentials = await authService.createAccount(input);
  res.status(201).json(credentials);
});

const login = asyncHandler(async (req, res) => {
  const input = loginSchema.parse(req.body);
  res.json(await authService.login(input));
});

const me = asyncHandler(async (req, res) => {
  res.json({ user: authService.publicUser(req.user) });
});

module.exports = { signup, login, me };

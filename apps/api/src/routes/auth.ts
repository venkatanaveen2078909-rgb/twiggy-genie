import { Router } from 'express';
import {
  getUserProfile,
  loginUser,
  registerUser,
  updateUserProfile,
} from '@twiggy/application';
import { requireAuth } from '../middleware/auth.js';

export const authRouter = Router();

authRouter.post('/register', async (req, res, next) => {
  try {
    const result = await registerUser(req.body);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const result = await loginUser(req.body);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const profile = await getUserProfile(req.userAuth!);
    res.status(200).json({ user: profile });
  } catch (err) {
    next(err);
  }
});

export const profileRouter = Router();

profileRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const profile = await getUserProfile(req.userAuth!);
    res.status(200).json({ profile });
  } catch (err) {
    next(err);
  }
});

profileRouter.patch('/', requireAuth, async (req, res, next) => {
  try {
    const profile = await updateUserProfile(req.userAuth!, req.body);
    res.status(200).json({ profile });
  } catch (err) {
    next(err);
  }
});

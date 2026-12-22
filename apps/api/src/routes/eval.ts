import { Router } from 'express';
import { createEvalToken } from '@twiggy/application';

export const evalRouter = Router();

/**
 * Mandatory evaluation endpoint:
 * POST /api/eval/token
 * Creates a fresh user + profile and returns { "token": "..." }
 */
evalRouter.post('/token', async (req, res, next) => {
  try {
    const { token } = await createEvalToken(req.body);
    res.status(200).json({ token });
  } catch (err) {
    next(err);
  }
});

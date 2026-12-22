import crypto from 'node:crypto';
import argon2 from 'argon2';
import { SignJWT, jwtVerify } from 'jose';
import { loadConfig } from '@twiggy/config';
import {
  EvalTokenRequestSchema,
  LoginRequestSchema,
  RegisterRequestSchema,
  UpdateProfileRequestSchema,
  type EvalTokenRequest,
} from '@twiggy/contracts';
import { prisma, withUserContext } from '@twiggy/database';
import { getCityCentroid, normalizeAllergens, type DietType } from '@twiggy/domain';
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from './errors.js';

export interface AuthContext {
  userId: string;
  role: 'USER' | 'ADMIN' | 'EVAL';
  isEvalUser: boolean;
}

export interface UserProfileView {
  userId: string;
  email: string | null;
  name: string;
  role: 'USER' | 'ADMIN' | 'EVAL';
  diet: DietType;
  allergens: string[];
  city: string;
  budgetInr: number | null;
  deliveryLat: number | null;
  deliveryLng: number | null;
  deliveryAddress: string | null;
}

function getSecretKey(): Uint8Array {
  const config = loadConfig();
  return new TextEncoder().encode(config.JWT_SECRET);
}

export async function signUserJwt(payload: AuthContext, expiresIn?: string): Promise<string> {
  const config = loadConfig();
  return new SignJWT({
    role: payload.role,
    isEvalUser: payload.isEvalUser,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(payload.userId)
    .setIssuer(config.JWT_ISSUER)
    .setAudience(config.JWT_AUDIENCE)
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime(expiresIn ?? config.JWT_EXPIRES_IN)
    .sign(getSecretKey());
}

export async function verifyUserJwt(token: string): Promise<AuthContext> {
  const config = loadConfig();
  try {
    const { payload } = await jwtVerify(token, getSecretKey(), {
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
    });
    const userId = payload.sub;
    if (!userId || typeof userId !== 'string') {
      throw new UnauthorizedError('Token missing subject claim.');
    }
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, isEvalUser: true },
    });
    if (!user) {
      throw new UnauthorizedError('User associated with token no longer exists.');
    }
    return {
      userId: user.id,
      role: user.role,
      isEvalUser: user.isEvalUser,
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      throw err;
    }
    throw new UnauthorizedError('Invalid or expired authentication token.');
  }
}

export async function createEvalToken(rawInput: unknown): Promise<{ token: string; userId: string }> {
  const parsed = EvalTokenRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError('Invalid evaluation token payload.', {
      issues: parsed.error.issues,
    });
  }

  const input: EvalTokenRequest = parsed.data;
  const config = loadConfig();
  const normalizedAllergens = normalizeAllergens(input.allergens);
  const centroid = getCityCentroid(input.city);
  const budgetInr =
    typeof input.budget === 'number' && Number.isFinite(input.budget)
      ? Math.round(input.budget)
      : null;

  const user = await prisma.user.create({
    data: {
      email: `eval-${crypto.randomUUID()}@eval.twiggy.local`,
      name: `Eval User (${input.city})`,
      role: 'EVAL',
      isEvalUser: true,
      profile: {
        create: {
          diet: input.diet,
          allergens: normalizedAllergens,
          city: input.city,
          budgetInr,
          deliveryLat: centroid?.lat ?? null,
          deliveryLng: centroid?.lng ?? null,
        },
      },
      cart: {
        create: {
          version: 1,
          cartHash: 'empty',
        },
      },
    },
  });

  await prisma.auditLog.create({
    data: {
      userId: user.id,
      actorType: 'SYSTEM',
      action: 'EVAL_TOKEN_ISSUED',
      entityType: 'User',
      entityId: user.id,
      correlationId: crypto.randomUUID(),
      outcome: 'SUCCESS',
      metadata: {
        diet: input.diet,
        allergens: normalizedAllergens,
        city: input.city,
        budgetInr,
      },
    },
  });

  const token = await signUserJwt(
    { userId: user.id, role: 'EVAL', isEvalUser: true },
    config.EVAL_JWT_EXPIRES_IN
  );

  return { token, userId: user.id };
}

export async function registerUser(
  rawInput: unknown
): Promise<{ token: string; user: UserProfileView }> {
  const parsed = RegisterRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError('Invalid registration data.', {
      issues: parsed.error.issues,
    });
  }

  const input = parsed.data;
  const email = input.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw new ConflictError('An account with this email already exists.', 'EMAIL_EXISTS');
  }

  const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
  const normalizedAllergens = normalizeAllergens(input.allergens);
  const centroid = getCityCentroid(input.city);

  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      name: input.name ?? email.split('@')[0] ?? 'User',
      role: 'USER',
      isEvalUser: false,
      profile: {
        create: {
          diet: input.diet,
          allergens: normalizedAllergens,
          city: input.city,
          budgetInr: input.budget ?? null,
          deliveryLat: centroid?.lat ?? null,
          deliveryLng: centroid?.lng ?? null,
        },
      },
      cart: {
        create: {
          version: 1,
          cartHash: 'empty',
        },
      },
    },
    include: { profile: true },
  });

  const token = await signUserJwt({
    userId: user.id,
    role: user.role,
    isEvalUser: false,
  });

  await prisma.auditLog.create({
    data: {
      userId: user.id,
      actorType: 'USER',
      action: 'USER_REGISTERED',
      entityType: 'User',
      entityId: user.id,
      correlationId: crypto.randomUUID(),
      outcome: 'SUCCESS',
      metadata: { city: input.city, diet: input.diet },
    },
  });

  return {
    token,
    user: toProfileView(user, user.profile!),
  };
}

export async function loginUser(
  rawInput: unknown
): Promise<{ token: string; user: UserProfileView }> {
  const parsed = LoginRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError('Invalid login credentials format.', {
      issues: parsed.error.issues,
    });
  }

  const email = parsed.data.email.toLowerCase();
  const user = await prisma.user.findUnique({
    where: { email },
    include: { profile: true },
  });

  if (!user || !user.passwordHash) {
    throw new UnauthorizedError('Invalid email or password.');
  }

  const valid = await argon2.verify(user.passwordHash, parsed.data.password);
  if (!valid) {
    await prisma.auditLog.create({
      data: {
        userId: user.id,
        actorType: 'USER',
        action: 'USER_LOGIN_FAILED',
        entityType: 'User',
        entityId: user.id,
        correlationId: crypto.randomUUID(),
        outcome: 'DENIED',
        metadata: {},
      },
    });
    throw new UnauthorizedError('Invalid email or password.');
  }

  const profile =
    user.profile ??
    (await prisma.userProfile.create({
      data: { userId: user.id, diet: 'veg', allergens: [], city: 'Bengaluru' },
    }));

  const token = await signUserJwt({
    userId: user.id,
    role: user.role,
    isEvalUser: user.isEvalUser,
  });

  await prisma.auditLog.create({
    data: {
      userId: user.id,
      actorType: 'USER',
      action: 'USER_LOGGED_IN',
      entityType: 'User',
      entityId: user.id,
      correlationId: crypto.randomUUID(),
      outcome: 'SUCCESS',
      metadata: {},
    },
  });

  return {
    token,
    user: toProfileView(user, profile),
  };
}

export async function getUserProfile(ctx: AuthContext): Promise<UserProfileView> {
  return withUserContext(ctx.userId, async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: ctx.userId },
      include: { profile: true },
    });
    if (!user || !user.profile) {
      throw new NotFoundError('User profile not found.');
    }
    return toProfileView(user, user.profile);
  });
}

export async function updateUserProfile(
  ctx: AuthContext,
  rawInput: unknown
): Promise<UserProfileView> {
  const parsed = UpdateProfileRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError('Invalid profile update payload.', {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  return withUserContext(ctx.userId, async (tx) => {
    const existing = await tx.userProfile.findUnique({ where: { userId: ctx.userId } });
    if (!existing) {
      throw new NotFoundError('User profile not found.');
    }

    const nextCity = data.city ?? existing.city;
    const centroid = data.city ? getCityCentroid(nextCity) : null;

    const updated = await tx.userProfile.update({
      where: { userId: ctx.userId },
      data: {
        diet: data.diet ?? existing.diet,
        allergens:
          data.allergens !== undefined ? normalizeAllergens(data.allergens) : existing.allergens,
        city: nextCity,
        budgetInr: data.budgetInr !== undefined ? data.budgetInr : existing.budgetInr,
        deliveryLat:
          data.deliveryLat !== undefined
            ? data.deliveryLat
            : data.city && centroid
              ? centroid.lat
              : existing.deliveryLat,
        deliveryLng:
          data.deliveryLng !== undefined
            ? data.deliveryLng
            : data.city && centroid
              ? centroid.lng
              : existing.deliveryLng,
        deliveryAddress:
          data.deliveryAddress !== undefined ? data.deliveryAddress : existing.deliveryAddress,
      },
    });

    const user = await tx.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    return toProfileView(user, updated);
  });
}

function toProfileView(
  user: { id: string; email: string | null; name: string; role: 'USER' | 'ADMIN' | 'EVAL' },
  profile: {
    diet: DietType;
    allergens: string[];
    city: string;
    budgetInr: number | null;
    deliveryLat: number | null;
    deliveryLng: number | null;
    deliveryAddress: string | null;
  }
): UserProfileView {
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    diet: profile.diet,
    allergens: profile.allergens,
    city: profile.city,
    budgetInr: profile.budgetInr,
    deliveryLat: profile.deliveryLat,
    deliveryLng: profile.deliveryLng,
    deliveryAddress: profile.deliveryAddress,
  };
}

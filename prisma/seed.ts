import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import argon2 from 'argon2';
import { prisma } from '../packages/database/src/index.js';
import {
  normalizeAllergens,
  parseOpenHours,
  sanitizeCatalogText,
} from '../packages/domain/src/index.js';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export async function seedDatabase(): Promise<{
  restaurants: number;
  dishes: number;
}> {
  const dataDir = path.resolve(process.cwd(), 'data', 'twiggy_genie_v1');
  const restaurantsRaw = JSON.parse(
    await fs.readFile(path.join(dataDir, 'restaurants.json'), 'utf8')
  ) as RawRestaurant[];
  const dishesRaw = JSON.parse(
    await fs.readFile(path.join(dataDir, 'dishes.json'), 'utf8')
  ) as RawDish[];

  if (process.env.SEED_IF_EMPTY === 'true') {
    const [restCount, dishCount, demoExists, adminExists] = await Promise.all([
      prisma.restaurant.count(),
      prisma.dish.count(),
      prisma.user.findUnique({ where: { email: 'demo@twiggy.app' }, select: { id: true } }),
      prisma.user.findUnique({ where: { email: 'admin@twiggy.app' }, select: { id: true } }),
    ]);
    if (
      restCount >= restaurantsRaw.length &&
      dishCount >= dishesRaw.length &&
      demoExists &&
      adminExists
    ) {
      console.log(
        `SEED_IF_EMPTY=true: database already populated (${restCount} restaurants, ${dishCount} dishes); skipping upsert.`
      );
      return { restaurants: restCount, dishes: dishCount };
    }
  }

  console.log(
    `Seeding Twiggy Genie dataset: ${restaurantsRaw.length} restaurants, ${dishesRaw.length} dishes...`
  );

  for (const r of restaurantsRaw) {
    const hours = parseOpenHours(r.open_hours);
    const { safeText } = sanitizeCatalogText(r.description);

    await prisma.restaurant.upsert({
      where: { id: r.id },
      update: {
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        rawDescription: r.description,
        safeDescription: safeText,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        openStartMinute: hours.openStartMinute,
        openEndMinute: hours.openEndMinute,
        crossesMidnight: hours.crossesMidnight,
        isOpen: r.is_open,
        priceBand: r.price_band,
        datasetVersion: 'twiggy_genie_v1',
        rawPayload: r as unknown as object,
      },
      create: {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        rawDescription: r.description,
        safeDescription: safeText,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        openStartMinute: hours.openStartMinute,
        openEndMinute: hours.openEndMinute,
        crossesMidnight: hours.crossesMidnight,
        isOpen: r.is_open,
        priceBand: r.price_band,
        datasetVersion: 'twiggy_genie_v1',
        rawPayload: r as unknown as object,
      },
    });
  }

  // Upsert dishes in chunks for speed while preserving exact IDs & rawPayload
  const chunkSize = 200;
  for (let i = 0; i < dishesRaw.length; i += chunkSize) {
    const chunk = dishesRaw.slice(i, i + chunkSize);
    await prisma.$transaction(
      chunk.map((d) =>
        prisma.dish.upsert({
          where: { id: d.id },
          update: {
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: normalizeAllergens(d.allergens),
            allergensVerified: true,
            priceInr: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
            isAvailable: true,
            datasetVersion: 'twiggy_genie_v1',
            rawPayload: d as unknown as object,
          },
          create: {
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: normalizeAllergens(d.allergens),
            allergensVerified: true,
            priceInr: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
            isAvailable: true,
            datasetVersion: 'twiggy_genie_v1',
            rawPayload: d as unknown as object,
          },
        })
      )
    );
  }

  // Seed demo user and admin user idempotently
  const demoEmail = 'demo@twiggy.app';
  const existingDemo = await prisma.user.findUnique({ where: { email: demoEmail } });
  if (!existingDemo) {
    const passwordHash = await argon2.hash('DemoPass123!', { type: argon2.argon2id });
    await prisma.user.create({
      data: {
        email: demoEmail,
        passwordHash,
        name: 'Aarav (Demo)',
        role: 'USER',
        isEvalUser: false,
        profile: {
          create: {
            diet: 'veg',
            allergens: ['peanut'],
            city: 'Bengaluru',
            budgetInr: 600,
          },
        },
      },
    });
  }

  const adminEmail = 'admin@twiggy.app';
  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (!existingAdmin) {
    const passwordHash = await argon2.hash('AdminPass123!', { type: argon2.argon2id });
    await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash,
        name: 'Twiggy Admin',
        role: 'ADMIN',
        isEvalUser: false,
        profile: {
          create: {
            diet: 'nonveg',
            allergens: [],
            city: 'Bengaluru',
            budgetInr: null,
          },
        },
      },
    });
  }

  return { restaurants: restaurantsRaw.length, dishes: dishesRaw.length };
}

const isCli = process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js');
if (isCli) {
  seedDatabase()
    .then((res) => {
      console.log('Seed completed:', res);
      return prisma.$disconnect();
    })
    .catch(async (err) => {
      console.error('Seed failed:', err);
      await prisma.$disconnect();
      process.exit(1);
    });
}

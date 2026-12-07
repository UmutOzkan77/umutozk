import { randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import sharp from "sharp";
import { nameKey, RequestError } from "./validation.js";

const pageSize = 12;
const maxImages = 6;
let initialized;

function sql() { return neon(process.env.DATABASE_URL); }

// Separate tables ensure that submission limits and feeds never overlap with Ödev 1.
async function ready(db) {
  if (!initialized) {
    initialized = db.transaction([
      db`SELECT pg_advisory_xact_lock(20261207, 2)`,
      db`CREATE TABLE IF NOT EXISTS assignment2_posts (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        created_at timestamptz NOT NULL DEFAULT now(),
        name text NOT NULL,
        name_key text NOT NULL UNIQUE,
        browser_id uuid NOT NULL UNIQUE,
        live text NOT NULL
      )`,
      db`CREATE TABLE IF NOT EXISTS assignment2_images (
        id uuid PRIMARY KEY,
        post_id integer NOT NULL REFERENCES assignment2_posts(id) ON DELETE CASCADE,
        position smallint NOT NULL CHECK (position BETWEEN 0 AND 5),
        data bytea NOT NULL,
        UNIQUE (post_id, position)
      )`,
    ]).catch(error => { initialized = undefined; throw error; });
  }
  await initialized;
}

const imageEncoding = /^[A-Za-z0-9+/]+={0,2}$/;
const maxUploadImageBytes = 250_000;
const maxStoredImageBytes = 150_000;

function link(value) {
  if (typeof value !== "string" || value.length > 600) return null;
  try {
    const url = new URL(value.trim());
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

async function image(value) {
  const maxBase64Length = Math.ceil(maxUploadImageBytes / 3) * 4;
  if (typeof value !== "string" || value.length > maxBase64Length || !imageEncoding.test(value)) {
    throw new RequestError(400, "Görsellerden biri geçersiz veya çok büyük.");
  }
  const raw = Buffer.from(value, "base64");
  try {
    const input = sharp(raw, { limitInputPixels: 2_560_000 });
    const meta = await input.metadata();
    if (!["webp", "jpeg"].includes(meta.format) || meta.pages > 1 ||
        meta.width > 1600 || meta.height > 1600 || raw.length > maxUploadImageBytes) {
      throw new Error("Invalid dimensions, format or file size");
    }

    for (let maxSide = Math.max(meta.width, meta.height); maxSide >= 1; maxSide = Math.floor(maxSide * .76)) {
      const compressed = await input.clone()
        .resize(maxSide, maxSide, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 65 })
        .toBuffer();
      if (compressed.length <= maxStoredImageBytes) return compressed;
    }
    throw new Error("Image could not be reduced to the storage limit");
  } catch {
    throw new RequestError(400, "Görsellerden biri açılamadı. Dosyayı yeniden ekle.");
  }
}


export async function submissionFrom(body) {
  const live = link(body?.live);
  if (!live) throw new RequestError(400, "Geçerli bir canlı proje bağlantısı gir.");
  if (!Array.isArray(body.images) || body.images.length < 1 || body.images.length > maxImages) {
    throw new RequestError(400, "Supabase tablolarından 1–6 ekran görüntüsü ekle.");
  }
  const images = await Promise.all(body.images.map(image));
  return { live: live.href, images };
}

function postFrom(row) {
  return { id: row.id, name: row.name, createdAt: row.created_at, live: row.live,
    images: row.images.map(image => image.id) };
}

export async function getFeed(profile, before) {
  const db = sql();
  await ready(db);
  const queries = [db`
    SELECT p.id, p.name, p.created_at, p.live,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', i.id) ORDER BY i.position)
        FROM assignment2_images i WHERE i.post_id = p.id), '[]'::jsonb) AS images
    FROM assignment2_posts p
    WHERE (${before}::integer IS NULL OR p.id < ${before})
    ORDER BY p.id DESC LIMIT ${pageSize + 1}
  `];
  if (profile) queries.push(db`
    SELECT p.id, p.name, p.created_at, p.live,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', i.id) ORDER BY i.position)
        FROM assignment2_images i WHERE i.post_id = p.id), '[]'::jsonb) AS images,
      p.browser_id = ${profile.browserId}::uuid AND p.name_key = ${nameKey(profile.name)} AS mine
    FROM assignment2_posts p
    WHERE p.browser_id = ${profile.browserId}::uuid OR p.name_key = ${nameKey(profile.name)}
    ORDER BY mine DESC LIMIT 1
  `);
  const [posts, matches = []] = await db.transaction(queries);
  const match = matches[0];
  return { posts: posts.slice(0, pageSize).map(postFrom),
    before: posts.length > pageSize ? posts[pageSize - 1].id : null,
    delivery: match ? (match.mine ? { state: "mine", post: postFrom(match) } : { state: "taken" }) : null };
}

export async function publishPost(profile, submission) {
  const db = sql();
  await ready(db);
  const files = submission.images.map((file, position) => ({ id: randomUUID(), position, data: file.toString("base64") }));
  const [row] = await db`
    WITH submitted AS (
      INSERT INTO assignment2_posts (name, name_key, browser_id, live)
      VALUES (${profile.name}, ${nameKey(profile.name)}, ${profile.browserId}::uuid, ${submission.live})
      ON CONFLICT DO NOTHING
      RETURNING id, name, created_at, live
    ), attached AS (
      INSERT INTO assignment2_images (id, post_id, position, data)
      SELECT f.id, s.id, f.position, decode(f.data, 'base64')
      FROM submitted s
      CROSS JOIN jsonb_to_recordset(${JSON.stringify(files)}::jsonb)
        AS f(id uuid, position smallint, data text)
      RETURNING post_id
    )
    SELECT * FROM submitted
  `;
  if (row) return { ...postFrom({ ...row, images: files }), added: true };
  const { delivery } = await getFeed(profile, null);
  return delivery?.state === "mine" ? delivery.post : null;
}

export async function getImage(id) {
  const db = sql();
  await ready(db);
  const [row] = await db`SELECT encode(data, 'base64') AS data FROM assignment2_images WHERE id = ${id}::uuid`;
  return row ? Buffer.from(row.data, "base64") : null;
}

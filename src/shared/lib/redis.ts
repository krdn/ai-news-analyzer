import IORedis from "ioredis";

const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6382";

// 캐시용 논리 DB. BullMQ 잡 큐(DB 0)와 키스페이스를 분리해
// 충돌을 막고, 캐시만 안전하게 FLUSHDB 할 수 있게 한다.
const CACHE_DB = 1;

const globalForRedis = globalThis as unknown as {
  redis: IORedis | undefined;
  cacheRedis: IORedis | undefined;
};

// BullMQ 잡 큐 전용 커넥션 (DB 0)
export const redis =
  globalForRedis.redis ??
  new IORedis(REDIS_URL, {
    maxRetriesPerRequest: null,
  });

// 캐시 전용 커넥션 (DB 1). 같은 인스턴스의 다른 논리 DB를 쓴다.
export const cacheRedis =
  globalForRedis.cacheRedis ??
  new IORedis(REDIS_URL, {
    maxRetriesPerRequest: null,
    db: CACHE_DB,
  });

if (process.env.NODE_ENV !== "production") {
  globalForRedis.redis = redis;
  globalForRedis.cacheRedis = cacheRedis;
}

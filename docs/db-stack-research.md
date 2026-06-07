# AI News Analyzer DB 스택 리서치 종합

> 작성일: 2026-06-07
> 방법: 4개 축(vector / graph / relational+timeseries / cache-kv-search) 병렬 리서치 →
> 축별 적대적 검증 → 라이브 코드 실측 검증 → 단일 권고 종합.
> 검증 단계에서 잡힌 사실 오류·과장·오버엔지니어링은 모두 반영했다.

> **선결 전제(모든 sizing의 근거):** 라이브 DB 미접근으로 실제 행 수 미확인.
> `SELECT count(*) FROM comments;` 1회 실측이 벡터/BRIN 도입 분기의 **최우선 선결 조건**이다.
> 코드 기반 추정상 댓글은 수십만~저(低)백만 행 규모로, 이 가정이 깨지면 일부 등급이 상향된다.

---

## 0. 현재 스택 요약 및 핵심 진단

현재 스택은 **PostgreSQL 16 + Redis 7(BullMQ 전용)** 이며, 이 워크로드(셀럽 수십 명·댓글
수십만~저백만 행·단일 운영자·홈서버)에 **구조적으로 적합하다 — 교체 불필요**.

- `SentimentSnapshot`이 이미 앱이 사전 집계한 머티리얼라이즈드 테이블이라 시계열 DB의 핵심
  가치(집계 가속)를 수동으로 달성했다.
- Redis 기반 응답 캐시(`cache.ts`의 `getCached`)도 `/api/sentiment`·`/api/events`에 **이미 가동 중**.

비어 있는 것은:

1. **한국어 전문검색** — 현재 `ILIKE` 부분일치뿐, 교착어 특성상 "이재명이/이재명을"을 못 잡음
2. **`String[]` emotions/topics 컨테인먼트 필터의 GIN 인덱스** — 단, **현재 그런 필터 쿼리 자체가 없음**(아래 §3 정정)
3. **의미 유사도/임베딩 검색** — near-dup 기사·유사 댓글 군집 미구현
4. **캐시 위생** — 캐시와 BullMQ가 동일 Redis 논리DB 공유 (→ 본 작업에서 분리 완료, 아래 §4)

**결론: 비어 있는 칸의 대부분은 새 DB가 아니라 기존 PostgreSQL/Redis 확장으로 메워진다.**

> 참고: CLAUDE.md의 "리소스 제한적" 전제는 실측상 30GB/22코어·가용 ~7GB로 다소 과장이나,
> Ollama가 상주하므로 JVM 무거운 검색엔진 동시 운용을 배제한다는 방향성은 유효하다.

---

## 1. Vector DB

**1순위 후보: pgvector (PostgreSQL extension).** 등급을 둘로 분리해야 정확하다.

- **도구 선택으로서: [강력추천]** — "벡터를 한다면, 전용 벡터 DB가 아니라 pgvector로 하라."
  이미 PG를 쓰므로 `postgres:16-alpine` → `pgvector/pgvector:pg16` **이미지 한 줄 교체 +
  `CREATE EXTENSION vector`** 로 끝난다(신규 컨테이너·포트·볼륨 0). 모든 벡터 유스케이스가
  `celebrity_id` 같은 관계형 필터와 결합되므로 **단일 SQL에서 JOIN + ANN**이 된다. 전용 벡터
  DB(Qdrant 등)는 메타데이터를 payload로 역정규화하고 **PG와 상시 동기화(이중 쓰기)** 해야 하는데,
  이 동기화 비용 + JOIN 상실이 진짜 비용이다.
- **도입 우선순위로서: [조건부추천 / 나중]** — **지금 확정적으로 필요한 벡터 유스케이스가 없다.**
  5개 유스케이스(near-dup 기사, 유사 댓글, 토픽 군집, 감성 RAG few-shot, 셀럽 토픽 유사도) 중
  단일 개발자에게 지금 가치 있는 건 **near-dup 기사 탐지 1개뿐**이며, 그조차 벡터 없이
  `pg_trgm`/`tsvector`/SimHash로 더 싸게 가능하다.

**임베딩 모델:** **bge-m3 (1024차원, MIT, 8192 컨텍스트)** 1순위. 한국어 강함,
`ollama pull bge-m3`로 기존 Ollama에 바로. mxbai-embed-large는 512 컨텍스트·영어 중심이라 비권장.

- **검증 정정:** bge-m3의 "dense+sparse+ColBERT 동시 지원"은 **이 인프라에선 거짓** — Ollama
  `/api/embeddings`는 **dense 단일 벡터만** 반환한다. dense 단일 1순위로만 정당화하면 된다.

**반드시 인지할 sizing/통합 사실:**

- **RAM 산술:** "<10M 벡터, 수 GB 여유"는 틀림. **10M × 1024 × 4B ≈ 38GB(원본 벡터만)** +
  비슷한 크기 HNSW = **60~80GB**. "수 GB"는 ~1M 규모에서만 성립.
- **halfvec(2-byte):** pgvector `halfvec`로 저장·인덱스를 **절반**으로(38GB→19GB).
  pgvectorscale보다 먼저 검토.
- **Prisma 7 드리프트 버그(#28867):** `Unsupported("vector")` 사용 시 `prisma migrate`가
  "Drift detected"로 실패하는 회귀. 현재 7.5.0 핀이라 직접 영향. → **vector 컬럼 + HNSW
  인덱스는 raw-SQL 마이그레이션으로 Prisma 관리 밖에서** 격리.

| 후보 | 등급 | 근거 |
|---|---|---|
| **pgvector** | **[강력추천](도구) / [조건부추천·나중](도입)** | 컨테이너 0·JOIN·트랜잭션 정합성. 단 지금 확정 유스케이스 없음 |
| pgvectorscale | [보류] | DiskANN 디스크 효율. 수천만 행+RAM 압박 시 |
| Qdrant | [조건부추천] | "pgvector 졸업" 시 유일한 방어 가능 다음 선택지. Apache-2.0 |
| Weaviate / Milvus / Chroma | [보류]~[불필요] | 홈서버 단일노드엔 무겁거나 과잉설계 |

---

## 2. Graph DB

**정직한 평가: 현 시점 그래프 DB 불필요 — 도입 시 오버엔지니어링.** 스키마 증거가 이를 뒷받침한다.

요청된 5개 유스케이스 중 4개가 1~2홉 co-occurrence(JOIN/CTE)이며, 진짜 그래프 모양인 2개(이벤트
인과 체인·댓글 동시언급 커뮤니티)는 **데이터 자체가 없다**:

- `Comment.emotions/topics`는 `String[]` 배열(미정규화)
- `Event`에 self-relation FK(`parentEventId`) 부재
- `author`는 nullable·익명이라 식별 불가

**그래프를 순회하기 전에 ETL로 그래프를 만들어내야 하는 상태 = 인프라가 데이터를 앞지르는 투기.**

- **검증 정정:** 원본은 Memgraph·ArangoDB를 라이선스(BSL/BUSL)로 탈락시켰으나, SSPL/BSL/BUSL의
  트리거는 대부분 "DB를 SaaS로 재배포". **단일 개발자 셀프호스팅 + 재배포 없음 → 라이선스 조항 사실상
  미발동.** 올바른 탈락 근거는 **(1) 별도 컨테이너 RAM·운영 부담, (2) 그래프 데이터 부재**다.

| 후보 | 등급 | 근거 |
|---|---|---|
| Apache AGE | [조건부추천] | DB 안 늘리는 유일 옵션(PG16 지원). 단 Prisma 밖 raw-query 마찰 + 진짜 트래버설 착수 시에만 |
| Neo4j | [보류] | 진짜 그래프엔 최강이나 별도 JVM·RAM·ETL이 현재 요구에 과함 |
| Memgraph | [보류] | in-memory RAM 부담(라이선스 아님) |
| ArangoDB | [보류] | 별도 RAM·운영(라이선스 아님) |
| KuzuDB | [불필요] | 2025-10 프로젝트 archive(스폰서 포기). 신규 도입 금지 |
| FalkorDB | [빠진 후보, 그래도 지금 아님] | "이미 Redis 쓰니 시너지"는 착시 — BullMQ Redis와 co-locate 불가, 결국 별도 컨테이너 |

**비례적 단계(필요해질 때):** ① PG `unnest()`+GROUP BY / `Event.parentEventId` +
`WITH RECURSIVE` → ② materialized edge 테이블 + `graphology`(npm) / 워커 `networkx` →
③ 그래도 부족할 때만 AGE. **현 단계 실제 권고는 "아무것도 도입하지 않음".**

---

## 3. Relational + 시계열 확장

### GIN on `Comment.emotions` / `topics` — **[안 함 / 정정]**

> **라이브 코드 검증 결과 보고서 원안을 정정함.**
> 원안은 "comment-feed의 감정/토픽 필터를 GIN으로 가속"이라 권고했으나, **코드베이스 어디에도
> `emotions`/`topics`를 배열 컨테인먼트 필터(Prisma `has`/`hasSome`/`hasEvery`, raw SQL
> `@>`/`&&`/`= ANY()`)로 쓰는 쿼리가 없다.** 두 컬럼 모두 `select`로 값만 꺼내 앱에서 집계할 뿐이다.
> 쓰지 않을 인덱스는 읽기 기여 0, 쓰기·VACUUM 비용만 추가 → YAGNI 위반.
> **권고: 감정/토픽 필터 기능을 실제로 만들 때 같은 PR에서 `@@index([emotions], type: Gin)`
> 한 줄을 추가하라. 지금은 추가하지 않는다.**

### 그 밖의 PG 네이티브 최적화 (인프라 0)

- **[강력추천·단 조건부 타이밍] BRIN on 시간 컬럼** — `publishedAt`(nullable·일부 소스 미충전)이
  아니라 **`collectedAt`(항상 채워짐·append-only)에 걸어야** 물리 적재 순서와 일치해 효과가 난다.
  댓글 100만 행 근접 시 도입. **함정:** `CREATE INDEX`는 테이블 잠금 → `--create-only` 후
  트랜잭션 밖에서 `CREATE INDEX CONCURRENTLY`. 추가 전 `pg_stat_user_indexes`로 죽은 인덱스 1회 점검.
- **[조건부추천] 부분 인덱스(DEEP 댓글)** — DEEP 재조회가 실제 느려질 때만. 그 전엔 YAGNI.

### 한국어 FTS (검색 축과 통합 — §4 참조)

PG 네이티브 `tsvector`는 한국어 형태소 미지원이라 사실상 무용 → 확장 필요.

- **`pg_bigm`** (2-gram·GIN·**crash-safe**·가벼움) 우선
- 품질·관련도 필요 시 **`PGroonga`** (형태소·**pg_bigm보다 ~2배 빠름**, *50배 아님 — 검증 정정*)
- **단 PGroonga는 인덱스 crash-safe 아님 → 홈서버 정전 시 REINDEX 리스크.** 처음부터 PGroonga로 가지 말 것.

### TimescaleDB — [조건부추천 / 보류]

- **검증 정정:** "alpine 미지원·Debian 강제"는 틀림. `timescale/timescaledb:latest-pg16`
  **alpine 이미지 존재**(HA 이미지만 Ubuntu).
- 가치는 "시계열 추가"가 아니라 **수제 스냅샷 워커를 연속집계로 대체**. 단 스냅샷이 이미 잘 동작·테이블이
  작음 → 댓글 수천만 행 + 스냅샷 워커가 부담될 때만. 지금은 보류.

### 기타

- **PG 네이티브 파티셔닝:** [보류] — PK에 파티션 키 포함 강제(현재 `id` 단독 PK 변경 리스크).
- **ClickHouse(OLAP):** [불필요] — 저백만 행엔 명백한 오버엔지니어링. 댓글 수억 행 + 실시간 애드혹
  분석 수요 전엔 금지.

---

## 4. 캐시 / KV / 검색 계층

### Redis 위생 — **본 작업에서 일부 적용 완료**

> **검증 정정 — 헤드라인 재정의:** 원본은 "Redis를 캐시로 확장"이라 했으나 **캐싱은 이미 가동 중**.

- **[적용 완료] 캐시 전용 논리DB 분리** — `cache.ts`와 `queue.ts`가 동일 Redis 싱글톤·동일
  논리DB(DB 0)를 공유하던 것을, **캐시 전용 ioredis 클라이언트(`cacheRedis`, DB 1)** 로 분리.
  키스페이스 충돌 방지 + 캐시만 안전하게 `FLUSHDB` 가능.
  - 구현: `src/shared/lib/redis.ts`에 `cacheRedis`(`{ db: 1 }`) export 추가, `cache.ts`가 사용.
  - 주의: 공유 `redis` 인스턴스에 `.select(1)` 하면 안 됨(BullMQ가 그 커넥션을 DB 0으로 점유).
    별도 클라이언트가 정답.
- **[불가 — 제외] `maxmemory` + `allkeys-lru`** — `maxmemory-policy`는 **인스턴스 전역**이라
  논리DB별로 못 건다. 게다가 캐시 키는 전부 EX(120/300s)라 자동 만료 → maxmemory 자체가 거의 불필요.
  BullMQ DB도 기본 `noeviction`이라 안전.
- **[skip — YAGNI] 캐시 무효화 호출** — `invalidateCache`는 export됐으나 호출처 0(실측). 다만
  TTL이 이미 120/300s라 무효화를 넣어도 줄일 staleness가 최대 2~5분. 감성 대시보드엔 문제 아님 →
  필요해지면 추가하되, 넣을 땐 `KEYS` 금지(`SCAN MATCH`) + `events:all:*` 키도 함께 무효화.

### Redis 8-alpine 핀 업그레이드 — [추천·무해]

AGPLv3 회귀로 무료, 보안 패치. 단 명분 축소: 검색=PG확장/Meilisearch·벡터=pgvector로 가므로
RediSearch/Vector Sets를 Redis에서 쓸 일이 사실상 없다(Vector Sets는 preview/비-GA라 프로덕션 부적합).

### 검색엔진 — Meilisearch [조건부추천 / 나중]

Rust 경량, charabia 한국어 세그먼터(Typesense보다 CJK 우위), 오타·하이라이트·패싯. **검색 UX가 실제
기능이 될 때만.** 그 전엔 컨테이너 0인 **PGroonga/pg_bigm 우선**.
**OpenSearch/ES [불필요]** — JVM 1~2GB+, 가용 7GB 호스트에 Ollama·PG·앱·워커와 공존 과중.

### Valkey 이전 — [보류]

AGPL 회귀로 긴급성 소멸. 내부용이라 AGPL 무해 → Redis 8 유지. AGPL이 정책상 걸리는 순간에만 무비용 전환.

---

## 5. 통합 권고 — 우선순위 로드맵

| 기술 | 도입 방식 | 해결하는 문제 | 우선순위 | 리소스 |
|---|---|---|---|---|
| **Redis 캐시 논리DB 분리** | 별도 ioredis 클라이언트(db:1) | 캐시·잡 키스페이스 충돌 | **적용 완료** | 0 |
| Redis 8-alpine 핀 | 이미지 태그 교체 | 보안 패치(AGPL 무해) | 지금(무해) | 0 |
| 기존 캐시를 무거운 라우트로 확대 | 기존 `cache.ts` 재사용 | `/compare`·`/report`·`admin/stats` DB 부하 | 다음 | 0 |
| **pg_bigm**(→ 필요 시 PGroonga) | 별도 확장(alpine 탈피 1회) | 한국어 부분/형태소 검색 | 다음(검색 수요 시) | 낮음 |
| near-dup 기사 탐지 | PG `pg_trgm`/`tsvector`/SimHash | 다른 URL 재게시 중복 | 다음(수요 시) | 0 |
| GIN on emotions/topics | Prisma 네이티브(2줄) | `String[]` 필터 — **필터 기능 생길 때** | 기능 추가 시 동시 | 0 |
| BRIN on `collectedAt` / 부분 인덱스(DEEP) | 수동 SQL | 시간범위·DEEP 재조회 스캔 | 다음(100만 행 근접) | 0 |
| **pgvector + bge-m3(dense) + halfvec** | 이미지 교체 + raw-SQL 마이그레이션 | 의미 유사도(유사 댓글·군집) | 나중(의미검색 기획 시) | 중(RAM=count×차원) |
| Meilisearch | 별도 컨테이너 +1 | 검색 UX(오타·하이라이트·패싯) | 나중(UX 기능 시) | 중 |
| TimescaleDB(alpine 이미지) | 이미지 교체 | 스냅샷 워커→연속집계 대체 | 나중(수천만 행) | 중 |
| Graph DB / Qdrant / ClickHouse / OpenSearch / 전용벡터DB | 별도 | (현 규모 미충족) | **불필요** | — |

### "내가 이 프로젝트 담당자라면" 3단계 실행 순서

1. **지금(거의 무료):** ✅ Redis 캐시 논리DB 분리(적용 완료). 동시에 `SELECT count(*) FROM comments;`
   **실측**(이후 모든 sizing 결정의 전제).
2. **수요가 생기면:** 한국어 검색은 `pg_bigm`(crash-safe, 가벼움)부터 — 컨테이너 0. near-dup 기사
   탐지도 우선 `pg_trgm`/`tsvector`로(벡터 없이). 감정/토픽 필터 기능 추가 시 GIN 인덱스 동시 추가.
   댓글 100만 행 근접 시 BRIN on `collectedAt`.
3. **데이터·수요가 커지면:** 의미 검색이 진짜 필요할 때만 `pgvector + bge-m3(dense) + halfvec`
   (raw-SQL 마이그레이션으로 Prisma 드리프트 회피). 검색 UX(오타/하이라이트)가 기능이 되면 Meilisearch.
   댓글 수천만 행 + 스냅샷 워커 부담 시 TimescaleDB(alpine 이미지). 그래도 부족하면 Qdrant로 졸업.

**원칙:** **새 DB·새 컨테이너를 추가하기 전에 기존 PostgreSQL/Redis 확장으로 해결하라.** 진짜로 새
컴포넌트가 정당화되는 지점은 단 둘 — **검색 UX(오타·하이라이트·패싯)를 정식 기능으로 만들 때의
Meilisearch**, 그리고 **pgvector조차 RAM/처리량으로 졸업했을 때의 Qdrant**뿐이다. 나머지는 전부
PG 확장(pgvector/pg_bigm/PGroonga/TimescaleDB) 또는 이미 가진 Redis로 해결된다.

---

## 6. 한눈에 보는 결론 (3줄 요약)

1. **현재 PostgreSQL 16 + Redis 7 스택은 이 규모에 구조적으로 적합** — 새 DB 추가는 대부분
   오버엔지니어링이며, 비어 보이던 칸도 기존 확장으로 메워지거나 아직 불필요하다.
2. **벡터·검색·시계열은 모두 "기존 PG/Redis 확장으로, 수요가 생길 때"** — 벡터는 pgvector
   (halfvec/raw-SQL 필수), 한국어 검색은 pg_bigm→PGroonga(~2배), 시계열은 TimescaleDB를 행 수가 큰 뒤.
3. **그래프 DB·전용 벡터 DB·ClickHouse·OpenSearch는 현 시점 불필요** — 그래프 탈락 근거는 라이선스가
   아니라 RAM/운영·데이터부재이고, 진짜 새 컴포넌트가 정당화되는 지점은 Meilisearch와 Qdrant뿐이다.

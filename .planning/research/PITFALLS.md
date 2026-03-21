# Domain Pitfalls

**Domain:** Python FSD Refactoring — 21K-line Monolithic News Sentiment Platform
**Source Project:** `/home/gon/projects/n8n/news-sentiment-analyzer2/`
**Researched:** 2026-03-21
**Confidence:** HIGH (all pitfalls grounded in direct source code inspection)

---

## Critical Pitfalls

Mistakes that cause rewrites, data loss, or complete breakage.

---

### Pitfall 1: Circular Import Between `entities/` and `features/`

**What goes wrong:**
FSD's strict dependency rule (`features → entities → shared`) breaks the moment any entity model references a feature-layer symbol (even indirectly). In the source project, `src/database/models.py` imports nothing outside itself — a clean base. During migration, the instinct is to co-locate repository logic (`save_article_to_db`) inside `entities/article/`. If that repository function then imports a `shared/` rate limiter or a `features/` analyzer, and any `features/` module imports from `entities/article/`, Python will deadlock on import.

**Why it happens:**
The source `tasks.py` currently holds DB-save helpers (`save_article_to_db`, `save_video_to_db`, `save_comments_to_db`) in the same file as Celery task definitions. When splitting these into FSD layers, the save helpers naturally want to live in `entities/`, but the Celery task registration via `@celery_app.task` decorator causes the worker module (features layer) to be imported at entity-layer load time.

**Consequences:**
`ImportError: cannot import name 'X' from partially initialized module` — this crashes the entire Celery worker startup and the Streamlit app simultaneously.

**Prevention:**
- `entities/` holds only SQLAlchemy model classes and thin repository functions. No Celery decorators, no analyzer calls.
- `shared/db/session.py` holds `get_session()` / `get_db()`. Entities import only from `shared/`.
- Celery task registration (`@celery_app.task`) must live entirely in `features/<domain>/tasks.py`, never in `entities/`.
- Use a dependency injection pattern: pass `db_session` into repository functions as a parameter rather than calling `get_session()` inside the repository.

**Detection:**
Run `python -c "from ai_news_analyzer.entities.article import ArticleRepository"` in isolation before any feature-layer code is written. If it fails, circular import exists.

**Phase:** Phase 1 (entities/ foundation) — get this right before any feature migration starts.

---

### Pitfall 2: Celery `include=` Path Breaks After Module Restructure

**What goes wrong:**
The current `celery_app.py` uses `include=["src.worker.tasks"]`. After FSD restructure, tasks will live in paths like `features/naver/tasks.py`, `features/youtube/tasks.py`, etc. If `include=` is not updated simultaneously, Celery workers start, appear healthy, but silently discard all task dispatches — the dashboard's "수집 시작" button sends tasks to the broker, Celery ACKs them, and they vanish.

**Why it happens:**
Celery's `include` list at worker startup time determines which modules register task functions. Changing the module path without updating `include=` means the task name registered in the broker (`src.worker.tasks.perform_news_collection`) no longer matches any loaded task. The beat schedule also uses string task names — it will silently stop triggering.

**Consequences:**
Silent failure. No exception thrown. `celery inspect registered` shows the old tasks are gone. Beat schedule continues emitting but nothing executes.

**Prevention:**
- Update `celery_app.py`'s `include=` list atomically with every new feature task module added.
- Use a module-discovery pattern: keep a `features/__init__.py` that lists all feature modules, and generate `include=` from it programmatically.
- After every migration phase, run `celery -A <app> inspect registered` and verify expected task names appear.
- Test specifically: dispatch a task from Python shell, check Celery log for receipt.

**Detection:**
`celery -A ai_news_analyzer.shared.celery_app inspect registered` returns empty or partial list after refactor.

**Phase:** Phase for each feature migration (Naver, YouTube, Twitter, Instagram, Community). Check after every feature move.

---

### Pitfall 3: `asyncio.run()` Inside Celery Task on Python 3.10+

**What goes wrong:**
The source project has a pattern in `tasks.py`:
```python
def run_async(coro):
    return asyncio.run(coro)
```
This works in the current monolith. After restructuring, if the Celery worker uses `gevent` or `eventlet` pool (common for I/O-heavy tasks like Playwright crawling), `asyncio.run()` creates a new event loop that conflicts with the monkey-patched event loop. The task crashes with `RuntimeError: This event loop is already running` or hangs indefinitely.

**Why it happens:**
Celery with `gevent` pool patches `asyncio` globally. `asyncio.run()` attempts to create a new loop but the gevent-patched environment already has one running. The source project's `celery_app.conf` does not currently specify `worker_pool`, so it defaults to `prefork` — this works. During refactoring, a well-meaning change to improve I/O concurrency (switching to `gevent`) triggers the conflict.

**Consequences:**
All async collector tasks (Playwright, Instagram async client, Twitter async GraphQL) hang or crash in the worker. The dashboard shows tasks stuck in "PENDING" state indefinitely.

**Prevention:**
- Maintain `prefork` pool (the existing default) for Celery workers throughout the refactor.
- If async support is needed inside a Celery task, use `nest_asyncio` explicitly and document why.
- Establish a rule: FSD `features/<domain>/tasks.py` Celery task functions are always synchronous wrappers. The async logic lives in `features/<domain>/collector.py` and is called via `asyncio.run()`. Never change the pool type without testing all five collectors.

**Detection:**
Tasks dispatched from dashboard never transition from PENDING to SUCCESS/FAILURE when async collectors are involved.

**Phase:** Phase 1 (shared/celery setup). Lock this architecture decision early.

---

### Pitfall 4: Streamlit `st.cache_resource` Holds Stale DB Session Across Page Navigation

**What goes wrong:**
The current `app.py` uses `@st.cache_resource` for `get_sentiment_analyzer()` and `@st.cache_data` for `load_all_press()`. In multipage Streamlit (splitting the 4,389-line `app.py` into separate page files), each page script is re-executed on navigation but `@st.cache_resource` objects are shared across the entire app session. If a page caches a `SessionLocal()` instance (rather than creating a new one per query), navigating between pages can return expired or transaction-corrupted sessions.

**Why it happens:**
The source `load_all_press()` opens a session inside a `@st.cache_data`-decorated function. This is fine for data caching. The danger is if someone moves DB-session creation into `@st.cache_resource` (which is for expensive non-serializable objects like ML models) during refactoring, assuming "sessions are expensive to create." SQLAlchemy sessions should NOT be cached — only the `Engine` and `SessionLocal` factory.

**Consequences:**
Queries succeed for one user/session but silently return stale data. In worst case: `DetachedInstanceError` when accessing relationship attributes on objects that were `expunge()`-d from a closed session that was resurrected from cache.

**Prevention:**
- `@st.cache_resource` is for: `SentimentAnalyzer`, `KeywordExtractor`, `TopicModeler`, `Engine` (SQLAlchemy engine).
- `@st.cache_data` is for: query results (DataFrames, lists of dicts). Never for SQLAlchemy ORM objects directly — always convert to dict/dataframe before returning from a cached function.
- DB sessions are created per-query in page functions, never cached. Pattern: `with get_session() as db: data = db.query(...)`.
- The existing `expunge()` pattern in `load_all_press()` is correct. Apply it universally.

**Detection:**
`DetachedInstanceError` in Streamlit logs, or data in page B reflects state from page A's unclosed transaction.

**Phase:** Phase covering Streamlit multipage split (dashboard refactor phase).

---

### Pitfall 5: Streamlit Session State Key Collisions Across Multipage Pages

**What goes wrong:**
When splitting `app.py` (4,389 lines, 48 functions) into separate page files, variables that were local function-scope in the monolith must become `st.session_state` keys in the multipage version to persist across reruns. Multiple pages that independently choose the key `"query"`, `"results"`, `"tab"`, or `"loading"` will overwrite each other's state on navigation.

**Why it happens:**
In the monolith, each tab section is isolated by function call scope. In multipage, all pages share the same `st.session_state` namespace. Without namespacing, two pages with `st.session_state["results"]` will corrupt each other.

**Consequences:**
Naver page's search results appear on YouTube page. Loading spinners from one page persist on another. Keyword search input from tab 1 pre-fills tab 2's input box.

**Prevention:**
- Establish a namespacing convention before writing any page: `st.session_state["naver__results"]`, `st.session_state["youtube__results"]`, etc.
- Create `shared/streamlit_keys.py` with string constants for all session state keys.
- Add a `reset_page_state(namespace: str)` helper in `shared/` that clears keys matching a given namespace prefix.

**Detection:**
Input in page A auto-populates page B's widget on first navigation. Data from one source appears in another source's table.

**Phase:** Phase 1 of Streamlit refactor (architecture design). Must be established before any page is written.

---

## Moderate Pitfalls

---

### Pitfall 6: ML Model Singleton Breaks Across Celery Worker Forks

**What goes wrong:**
`sentiment.py` uses a module-level singleton (`_analyzer_instances = {}`). On Celery `prefork` worker start, `preload_models()` is called via `worker_process_init` signal — this correctly pre-loads models per fork. During FSD refactoring, if `preload_models()` is moved to `shared/` and the `worker_process_init` signal registration is moved to a different location, the signal may not fire, causing the singleton to be empty on first task. This causes a cold load (20-30 second delay) on first task execution per worker.

**Prevention:**
- `shared/celery_app.py` must retain the `@worker_process_init.connect` signal handler.
- After any move of the preload logic, verify by running: dispatch a task, check worker log for `[Singleton] Creating new SentimentAnalyzer` vs `[Preload] Loading`.
- The singleton pattern itself (`_analyzer_instances` dict with double-checked locking) is correct — preserve it exactly.

**Phase:** Celery/shared setup phase.

---

### Pitfall 7: Import Path Breakage From `sys.path` Manipulation

**What goes wrong:**
`app.py` line 14: `sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), '../../')))`. This hack works in the monolith but becomes fragile in FSD where page files are in `app/pages/` subdirectories. The relative `../../` path resolves differently depending on where Streamlit discovers the page file.

**Prevention:**
- Eliminate all `sys.path` manipulation.
- Install the new project as a proper Python package (`pip install -e .` with `pyproject.toml` or `setup.py`).
- Use absolute package imports everywhere: `from ai_news_analyzer.shared.db import get_session`.
- Set `PYTHONPATH` in Docker Compose and in the `Makefile`'s `make dashboard` command as the single source of truth.

**Detection:**
`ModuleNotFoundError` on Streamlit page load that only affects specific pages, not others.

**Phase:** Project initialization (before any code is migrated).

---

### Pitfall 8: Rate Limiter Architecture Duplication Persists Into FSD

**What goes wrong:**
Twitter uses an in-memory `deque`-based `RateLimiter` (143 lines, `rate_limiter.py`). Instagram uses a Redis-backed `InstagramRateLimiter` (127 lines, separate `rate_limiter.py`). These are fundamentally different: Twitter's is per-process (not shared across workers), Instagram's is distributed (Redis-shared). If both are moved to `shared/rate_limiter.py` with a unified interface but the underlying implementations are naively merged, Twitter rate limits will be incorrectly enforced at process level while Instagram continues using Redis.

**Prevention:**
- Design `shared/rate_limiter.py` with two concrete implementations: `InMemoryRateLimiter` (Twitter) and `RedisRateLimiter` (Instagram/YouTube).
- Both implement the same `async def acquire() -> float` interface.
- Document why each collector uses a different backend: Twitter's private API is per-session (in-memory is correct), Instagram's 100 req/hour limit must be global across workers (Redis is correct).
- Do not "normalize" them into one implementation without understanding this distinction.

**Phase:** `shared/` layer extraction phase.

---

### Pitfall 9: SQLite Test DB Cannot Test PostgreSQL-Specific Features

**What goes wrong:**
`conftest.py` uses `sqlite:///:memory:`. The production schema uses PostgreSQL-specific types and behaviors: `JSON` columns (used for `keywords` in `Tweet` and `InstagramPost`), `unique=True` constraints with `nullable=False`, and `onupdate=datetime.now` in `Press`. SQLite silently ignores some of these, creating false-positive tests. After FSD migration, if tests continue using SQLite, real PostgreSQL failures (e.g., JSON column marshaling, index behavior) are invisible until the Docker container is deployed.

**Prevention:**
- Keep SQLite for unit tests of pure Python logic (sentiment analysis, keyword extraction, data transformation).
- Add a separate `pytest` marker `@pytest.mark.integration` that runs against a real PostgreSQL container (using the existing `news-dev-redis` / `news-dev` infrastructure on `192.168.0.5`).
- The `Makefile` should have `make test-unit` (SQLite, fast) and `make test-integration` (PostgreSQL, requires DB).
- Use `pytest-docker` or a pre-existing `docker-compose.test.yml` to spin up a test Postgres on demand.

**Phase:** Test infrastructure phase (early). Affects every subsequent phase's test coverage reliability.

---

### Pitfall 10: Streamlit `@st.cache_data` TTL Behavior in Multipage

**What goes wrong:**
`load_all_press()` uses `@st.cache_data(ttl=CACHE_TTL_SECONDS * 60)`. In multipage Streamlit, cache is shared across all pages. If the press list is cached from page A, page B that also calls `load_all_press()` will get the cached version — which is the correct and desired behavior. The pitfall is the inverse: if the cache key includes function arguments that differ per page (e.g., `load_data(source="naver")` vs `load_data(source="youtube")`), they cache independently, doubling memory usage per source type.

**Prevention:**
- For large DataFrames (article results, comment lists), always specify explicit `ttl` values.
- Cache at the query level (return DataFrame), not at the SQLAlchemy ORM object level.
- Profile memory usage after each dashboard page is added using `streamlit run --logger.level=debug`.

**Phase:** Dashboard refactor phase.

---

## Minor Pitfalls

---

### Pitfall 11: `datetime.now` vs `datetime.utcnow` Inconsistency Across Models

**What goes wrong:**
`CommunityPost.collected_at` uses `default=datetime.utcnow` while `Article.collected_at`, `Comment.collected_at`, and all other models use `default=datetime.now`. This creates timezone-inconsistent data in the existing production DB. During FSD migration, if a shared `TimestampMixin` is introduced with a single `default`, one or the other convention will be silently normalized — potentially corrupting time-based queries.

**Prevention:**
- Do NOT introduce a `TimestampMixin` in `entities/` that changes the default. Mirror the source exactly.
- Document the inconsistency as a known technical debt in `ARCHITECTURE.md`.
- Post-migration (v2), standardize to timezone-aware `datetime.now(timezone.utc)` with `TIMESTAMP WITH TIME ZONE` in PostgreSQL.

**Phase:** Entities migration phase. Note the inconsistency, do not fix it during refactor.

---

### Pitfall 12: PDF Reporter Has No Clear FSD Layer Home

**What goes wrong:**
`src/reporter/pdf_generator.py` generates legal evidence reports. It imports from `src/database/models.py` directly and is called from `app.py`. In FSD, there is no `reporter/` layer. Placing it in `features/` implies it is a user-facing feature; placing it in `shared/` implies it is infrastructure. Either choice made hastily creates a dependency ambiguity.

**Prevention:**
- Place in `features/reporter/` as a feature with its own `ui/` (Streamlit download button) and `service/` (PDF generation logic).
- The PDF service imports from `entities/` (read DB models) — this respects the dependency direction.
- `app/pages/` calls the feature's public API via `features/reporter/__init__.py`.

**Phase:** Reporting feature migration phase.

---

### Pitfall 13: `bulk_insert_mappings` Deprecation in SQLAlchemy 2.x

**What goes wrong:**
`tasks.py` uses `db.bulk_insert_mappings(Comment, comment_mappings)`. In SQLAlchemy 2.0+, `bulk_insert_mappings` is deprecated in favor of `session.execute(insert(Model), mappings)`. If the new project targets SQLAlchemy 2.x (the current venv has a recent version), using the deprecated API will trigger `LegacyAPIWarning` and may break in a future minor version.

**Prevention:**
- Check current SQLAlchemy version: `pip show sqlalchemy` in the source venv.
- When migrating `save_*_to_db` helpers to `entities/<domain>/repository.py`, replace `bulk_insert_mappings` with `session.execute(insert(Model).values(mappings))`.
- This is a one-time migration, not a post-migration upgrade.

**Phase:** Entities migration phase, when repository functions are written from scratch.

---

## Phase-Specific Warnings

| Phase Topic | Likely Pitfall | Mitigation |
|-------------|---------------|------------|
| `shared/` layer creation | Circular imports if `shared/celery_app.py` imports from `features/` | `shared/` must have zero imports from `features/` or `entities/` |
| `entities/` model migration | `datetime.now` vs `datetime.utcnow` inconsistency | Mirror source exactly, document as debt |
| Celery task split (1,261-line tasks.py) | `include=` path list not updated, silent task loss | Update `include=` atomically per feature |
| Streamlit page split (4,389-line app.py) | `st.session_state` key collisions | Establish namespace convention before first page |
| Rate limiter extraction | Twitter (in-memory) vs Instagram (Redis) merged incorrectly | Two concrete classes behind one interface |
| Test migration | SQLite masks PostgreSQL JSON/constraint failures | Add integration test tier early |
| ML model preload | `worker_process_init` signal not re-registered | Verify signal fires by checking cold-start time |
| Docker Compose update | `PYTHONPATH` not set, `sys.path` hacks remain | Install as editable package, set `PYTHONPATH` in compose |
| `async def` crawlers in Celery | Pool changed to `gevent`, asyncio.run() conflicts | Lock `prefork` pool, document the constraint |

---

## Sources

- Direct source code inspection: `/home/gon/projects/n8n/news-sentiment-analyzer2/src/`
  - `dashboard/app.py` (4,388 lines) — `st.cache_resource`, session state patterns
  - `worker/tasks.py` (1,260 lines) — `asyncio.run()`, `bulk_insert_mappings`, save helpers
  - `worker/celery_app.py` — `include=`, `worker_process_init`, `prefork` implicit default
  - `database/session.py` — singleton engine, `get_session()` pattern
  - `database/models.py` — 14 tables, `datetime.now` vs `utcnow` inconsistency
  - `collector/twitter/rate_limiter.py` — in-memory deque implementation
  - `collector/instagram/rate_limiter.py` — Redis-backed async implementation
  - `tests/conftest.py` — SQLite in-memory test setup
- Confidence: HIGH for all pitfalls (directly observed in source, not inferred)

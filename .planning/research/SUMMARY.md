# Project Research Summary

**Project:** AI News Analyzer (FSD Refactor)
**Domain:** Python monolith → Feature-Sliced Design (FSD) modular refactoring of a Korean news sentiment analysis platform
**Researched:** 2026-03-21
**Confidence:** HIGH

## Executive Summary

This project is a structural refactoring of a working, production-grade Python data pipeline (21K lines across 7 modules) into a maintainable FSD-layered architecture. The source system collects Korean news, social media, and community data across 5 sources (Naver, YouTube, Twitter, Instagram, DCInside), runs ML-based sentiment analysis via KoELECTRA/KcBERT, and presents results via a Streamlit dashboard backed by Celery task queues. The refactoring introduces no new features and makes no database schema changes — the goal is enforcing domain boundaries, eliminating code duplication, and making each slice independently testable.

The recommended approach applies FSD's unidirectional dependency rule (`app → features → entities → shared`) to a Python pipeline context. The migration order is strict: `shared/` infrastructure first (zero dependencies), then `entities/` (domain models, depends only on `shared/`), then `features/` (business operations, depends on `entities/` and `shared/`), and finally `app/` (entrypoints, depends on everything). This order is enforced by the architecture's own dependency graph and cannot be safely reversed. The largest risk files — `app.py` (4,389 lines) and `tasks.py` (1,261 lines) — must be split last, after the feature modules they depend on are stable.

The key risks fall into three categories: circular import chains during entity/feature boundary definition, silent Celery task loss when module paths change without updating `include=`, and Streamlit session state key collisions during the multipage split. All three are preventable with discipline during Phase 1 architecture setup. The async/sync boundary between Playwright crawlers (async) and Celery tasks (sync, prefork pool) is already correctly solved in the source project and must not be altered during the refactor.

---

## Key Findings

### Recommended Stack

The stack is almost entirely constrained — this is a refactor, not a greenfield project. Python 3.12 (already running), SQLAlchemy 2.0.48, Streamlit 1.55.0, Celery 5.6.2, and Playwright 1.58.0 are the core. The single meaningful upgrade opportunity is migrating SQLAlchemy model syntax from 1.x `Column()` style to 2.0 `Mapped[T]` + `mapped_column()` style — this is low-risk and delivers IDE type safety without touching the DB schema.

**Core technologies:**
- **Python 3.12.x**: Already running; BERTopic and Streamlit both require >=3.10, making 3.9 incompatible — old project constraint must be dropped
- **SQLAlchemy 2.0.48**: Upgrade model syntax to `Mapped[T]` style during refactor; do NOT change `__tablename__` or column names (production DB compatibility)
- **Streamlit 1.55.0**: Use `st.Page` + `st.navigation` API (v1.29+ recommended approach), not the older flat `pages/` directory
- **Celery 5.6.2 with prefork pool**: Keep `asyncio.run()` wrapping for Playwright tasks; do NOT switch to gevent/eventlet pool
- **BERTopic 0.17.4 + KeyBERT 0.9.0**: ML analysis stack; verified on Python >=3.10; install `bertopic[visualization]` for Plotly integration
- **ruff 0.6.x**: Replaces flake8 + black + isort as single tool; already partially configured in the source project

### Expected Features

The refactoring has a clear table stakes list — these are the minimum deliverables for the project to be considered a successful FSD migration rather than just renamed folders.

**Must have (table stakes):**
- FSD layer enforcement: `app → features → entities → shared` import direction, enforced via `__init__.py` public APIs
- Shared DB session factory in `shared/db/` replacing two incompatible session patterns (`db_session.get_session()` vs `SessionLocal()`)
- Unified `SentimentMixin` for SQLAlchemy models — `sentiment_score`, `sentiment_label`, `analysis_model` columns appear on 8 of 14 models with no shared definition
- Entity models in `entities/` — 14 tables split across 5 source domains and 3 system model groups
- Feature modules in `features/` — 5 collector features + 4 analysis features + reporting + scheduling
- Streamlit multipage structure — 4,389-line `app.py` split into 9 page files under `app/dashboard/pages/`
- Celery task split — 1,261-line `tasks.py` split into 6 domain task files of ~30-50 lines each
- Unified rate limiter in `shared/` with two concrete implementations (in-memory for Twitter, Redis-backed for Instagram)
- Async/sync boundary isolation — `asyncio.run()` wrapper owned by each feature's public `__init__.py`, not scattered through tasks

**Should have (differentiators):**
- Repository pattern per entity — moves all inline DB queries out of `app.py` and `tasks.py` into `entities/<domain>/repository.py`
- Celery task progress protocol — `shared/celery/progress.py` `TaskProgress` dataclass standardizing inconsistent `meta` schemas across tasks
- Cache TTL centralization — `shared/config/cache.py` replacing the inconsistent `CACHE_TTL_SECONDS * 60` pattern in `app.py`
- Session state namespacing — `shared/streamlit_keys.py` constants preventing key collisions across multipage navigation
- Feature-level test factories — `entities/<name>/tests/factories.py` composable test data replacing the single hardcoded `Article` fixture

**Defer to v2+:**
- `shared/db/bulk_save.py` generic abstraction — implement after at least 2 concrete `save_*_to_db` functions are migrated; abstract from real examples
- `features/analyze_topics/` (BERTopic) — heaviest ML dependency; validate core migration on lighter features first
- `features/reporter/` (PDF generation) — peripheral feature; migrate last to reduce risk surface
- uv migration (from pip + requirements.txt) — post-refactor improvement; drop-in but scope risk
- PostgreSQL integration test tier — desirable but adds CI infrastructure complexity; add after core migration validates

### Architecture Approach

The architecture applies FSD's four-layer model to a Python pipeline with three runtimes (Streamlit dashboard, Celery worker, CLI). The `shared/` layer holds infrastructure with zero business logic. `entities/` holds pure SQLAlchemy ORM definitions and thin repository query functions. `features/` holds the actual domain work — each collector feature owns its own crawler, repository, and Celery task definition. The `app/` layer is composed entirely of entrypoint wiring: `st.navigation()` routing, Celery autodiscovery, and CLI commands. No business logic lives in `app/`.

**Major components:**
1. `shared/` — DB session factory, Playwright browser factory, unified rate limiter, config, logging, Korean text utilities; build first
2. `entities/` (8 slices) — article, youtube, community, twitter, instagram, alert, press, user; pure models + repository queries only
3. `features/` (11 slices) — 5 collector features (`collect_naver`, `collect_youtube`, `collect_twitter`, `collect_instagram`, `collect_community`), 4 analysis features (`analyze_sentiment`, `analyze_keywords`, `analyze_topics`, `analyze_trends`), 1 reporting feature, 1 scheduling feature
4. `app/dashboard/` — `main.py` (router only) + 9 page files + shared UI components; split last
5. `app/worker/` — imports `features/schedule_tasks/` for Celery autodiscovery; thin wiring only

### Critical Pitfalls

1. **Circular imports at entities/features boundary** — entities must never import from features; save helpers (`save_article_to_db`) must live in `features/<domain>/repository.py`, not `entities/`; validate by importing each entity module in isolation before writing any feature code

2. **Silent Celery task loss after module path change** — `include=` in `celery_app.py` must be updated atomically with each new feature task module; verify with `celery inspect registered` after every migration phase; the dashboard "수집 시작" button will appear to work while tasks silently vanish

3. **`asyncio.run()` conflict if Celery pool changes** — the source project implicitly uses `prefork` (correct); switching to `gevent` during refactoring causes all Playwright tasks to hang in PENDING indefinitely; lock pool type in config with a comment explaining the constraint

4. **Streamlit session state key collisions across pages** — the monolith's function-scope variables become global `st.session_state` keys in multipage; establish `naver__`, `youtube__`, etc. namespacing convention in `shared/streamlit_keys.py` before the first page file is written

5. **`@st.cache_resource` applied to SQLAlchemy sessions** — cache resource is for ML models and the SQLAlchemy Engine only; sessions must be created per-query via `with get_session() as db:`; stale sessions cause silent `DetachedInstanceError` on relationship access

---

## Implications for Roadmap

Based on the combined research, the build order is architecturally determined by the dependency graph. Features cannot exist without entities; entities cannot exist without shared; app cannot exist without features. The 8-phase build order from ARCHITECTURE.md maps directly to a roadmap phase structure.

### Phase 1: Shared Infrastructure Foundation
**Rationale:** Zero upstream dependencies; everything else blocks on it; establishes conventions that prevent critical pitfalls
**Delivers:** `shared/db/session.py`, `shared/config/settings.py`, `shared/rate_limiter/` (InMemory + Redis implementations), `shared/http/browser.py` (Playwright factory), `shared/utils/korean.py`, `shared/logging/setup.py`, `shared/streamlit_keys.py` (session state namespacing), Celery app config with prefork pool locked
**Addresses:** Table-stakes items: unified DB session, unified rate limiter, session state namespace convention
**Avoids:** Pitfall 1 (circular imports), Pitfall 3 (asyncio/prefork), Pitfall 5 (session state collisions), Pitfall 8 (rate limiter merge error)

### Phase 2: Entity Layer Migration
**Rationale:** Pure structural move of 14 SQLAlchemy models from flat `models.py` into 8 domain-sliced entity packages; no logic changes except applying `Mapped[T]` 2.0 syntax
**Delivers:** `entities/article/`, `entities/youtube/`, `entities/community/`, `entities/twitter/`, `entities/instagram/`, `entities/alert/`, `entities/press/`, `entities/user/` with models, Pydantic schemas, and repository query functions; updated `conftest.py` importing all entity modules for test DB setup
**Uses:** SQLAlchemy 2.0 `Mapped[T]` + `mapped_column()` syntax; `shared/db/session.py` as only external dependency
**Avoids:** Pitfall 1 (entities importing from features), Pitfall 11 (datetime.now vs utcnow — mirror source exactly, document debt), Pitfall 13 (replace `bulk_insert_mappings` with SQLAlchemy 2.x `insert()` API)

### Phase 3: Core Analysis Features
**Rationale:** Sentiment and keyword analysis are stateless and testable in isolation; establishing their public APIs unblocks all 5 collector features that depend on them
**Delivers:** `features/analyze_sentiment/` (KoELECTRA/Ollama wrapper with `analyze()` and `analyze_batch()` public API preserved exactly), `features/analyze_keywords/` (KeyBERT wrapper); ML model singleton pattern and `worker_process_init` signal preserved
**Implements:** Analysis feature slice pattern that all other analysis features will follow
**Avoids:** Pitfall 6 (ML singleton breaks across Celery forks — `worker_process_init` signal must remain in shared Celery config)

### Phase 4: Collector Features (5 Sources)
**Rationale:** Each collector feature is independent and can be parallelized; Naver is highest priority as primary data source and establishes the collector pattern; Twitter and Instagram are most complex (anti-bot, session management) and should come last
**Delivers:** `features/collect_naver/`, `features/collect_youtube/`, `features/collect_community/`, `features/collect_twitter/`, `features/collect_instagram/` — each with crawler, repository (DB save helpers migrated from tasks.py), and sync public API wrapping async internals
**Uses:** Playwright 1.58.0 via `shared/http/browser.py`; rate limiters via `shared/rate_limiter/`
**Avoids:** Pitfall 7 (sys.path hacks — package installed as editable, PYTHONPATH set in Makefile and Docker Compose), Pitfall 8 (rate limiter backend distinction preserved per collector)

### Phase 5: Celery Task Split
**Rationale:** Tasks can only be migrated after their feature modules exist; this phase is a pure reorganization — 1,261-line `tasks.py` split into 6 files of ~30-50 lines each
**Delivers:** `features/schedule_tasks/` with 6 domain task files; `celery_app.conf.include=` updated atomically; beat schedule extracted to `beat_schedule.py`
**Avoids:** Pitfall 2 (include= path breakage — verify `celery inspect registered` after each file addition)

### Phase 6: Advanced Analysis Features
**Rationale:** BERTopic requires collected data to exist in entities; topic modeling and trend detection depend on phase 4 collector output
**Delivers:** `features/analyze_topics/` (BERTopic 0.17.4), `features/analyze_trends/` (spike detection and IssueAlert creation)
**Uses:** BERTopic with `bertopic[visualization]` extras; sentence-transformers 3.x

### Phase 7: Dashboard Split (Highest Risk)
**Rationale:** Splitting `app.py` last means all feature APIs it calls are stable and tested; attempting this earlier requires simultaneous refactoring of caller and callee
**Delivers:** `app/dashboard/main.py` (router only, `st.navigation()`), 9 page files (01_overview through 09_settings), shared UI components; no DB queries in any page file — all access via feature public APIs
**Avoids:** Pitfall 4 (st.cache_resource on DB sessions), Pitfall 5 (session state collisions — namespace convention already established in Phase 1), Pitfall 10 (cache TTL behavior in multipage)

### Phase 8: Reporting, Infrastructure, and Cleanup
**Rationale:** Peripheral features and infrastructure updates after core migration is complete and verified
**Delivers:** `features/reporter/` (PDF generation moved from `src/reporter/`), Docker Compose path updates, `app/cli/` entry points, `requirements/` split (base/ml/dev), optional mypy incremental type checking setup
**Avoids:** Pitfall 12 (PDF reporter layer home — place in `features/reporter/`, respects dependency direction)

### Phase Ordering Rationale

- The order is not optional: each phase is blocked by its predecessor due to strict import dependencies
- Parallelization opportunity exists within Phase 4: the 5 collector features share the same pattern and can be assigned to separate work streams after Naver proves the template
- The 4,389-line `app.py` and 1,261-line `tasks.py` are split last (phases 7 and 5) because they are the highest integration risk — both currently integrate every other component and splitting them before those components exist in FSD form would require simultaneous multi-file changes
- `shared/streamlit_keys.py` must be created in Phase 1 even though it is used by Phase 7 — the convention must be defined before any page work begins

### Research Flags

Phases likely needing deeper research during planning:
- **Phase 4 (Twitter, Instagram collectors):** Anti-bot detection patterns, Instagram session management with `instagrapi`, Twitter private GraphQL API tokens are environment-specific; may need implementation research on specific detection bypass techniques
- **Phase 6 (BERTopic):** BERTopic 0.17.4 has known performance issues with large corpora; topic modeling on production data volumes (unknown at this stage) may require tuning; integration testing needed

Phases with standard patterns (skip research-phase):
- **Phase 1 (shared/ infrastructure):** Well-documented patterns; SQLAlchemy session factory, Pydantic settings, rate limiter are standard Python
- **Phase 2 (entity migration):** Pure structural move with SQLAlchemy 2.0 syntax upgrade; official docs are authoritative
- **Phase 3 (analysis features):** KoELECTRA/KcBERT wrapper is verbatim copy from source; no novel implementation required
- **Phase 5 (Celery task split):** Mechanical reorganization with explicit verification steps
- **Phase 8 (reporting/infra):** fpdf2 PDF generation and Docker Compose path updates are standard operations

---

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| Stack | HIGH | All versions verified via PyPI; compatibility matrix confirmed; only BERTopic/torch integration at MEDIUM pending runtime testing |
| Features | HIGH | Sourced from direct code analysis of 21K-line production system; no ambiguity about what exists and what needs to move |
| Architecture | HIGH | FSD layer mapping verified against source code structure; Streamlit multipage docs confirmed; Celery task split pattern validated |
| Pitfalls | HIGH | All 13 pitfalls sourced from direct code inspection; `datetime.now` inconsistency, `bulk_insert_mappings` deprecation, `include=` path — all directly observed in source |

**Overall confidence:** HIGH

### Gaps to Address

- **ML model warm-up time under FSD**: The singleton preload pattern via `worker_process_init` is preserved in principle but the exact signal registration location (which module, which file) needs validation during Phase 3 implementation — a misplaced signal fires zero times and causes 20-30s cold starts on every task
- **Docker Compose PYTHONPATH configuration**: The source project uses `sys.path` manipulation which must be replaced with editable package install + `PYTHONPATH` env var; the exact Docker Compose change needs to be tested against the production deployment path at 192.168.0.5
- **BERTopic corpus size performance**: No data on current production data volumes; topic modeling may need chunking or incremental model updates if corpus exceeds ~100K documents
- **Twitter GraphQL token lifetime**: `collector/twitter/` uses private API tokens with unclear expiry; this is an operational concern rather than a refactoring concern, but should be documented during Phase 4
- **Integration test infrastructure**: PITFALLS.md recommends a `make test-integration` tier against real PostgreSQL for JSON column and constraint testing; standing this up requires either a dedicated test DB or careful test isolation against `news-dev` on 192.168.0.5

---

## Sources

### Primary (HIGH confidence)
- Direct codebase analysis of `/home/gon/projects/n8n/news-sentiment-analyzer2/src/` (21,000 lines)
  - `dashboard/app.py` (4,388 lines, 48 functions)
  - `worker/tasks.py` (1,260 lines, 19 functions)
  - `database/models.py` (324 lines, 14 models)
  - `collector/twitter/rate_limiter.py` + `collector/instagram/rate_limiter.py`
  - `tests/conftest.py`
- [Streamlit Multipage Overview](https://docs.streamlit.io/develop/concepts/multipage-apps/overview) — `st.navigation` recommended approach confirmed
- [Streamlit st.Page and st.navigation](https://docs.streamlit.io/develop/concepts/multipage-apps/page-and-navigation) — API details
- [SQLAlchemy 2.1 ORM Quickstart](https://docs.sqlalchemy.org/en/21/orm/quickstart.html) — `Mapped[T]` / `mapped_column()` syntax
- [BERTopic PyPI](https://pypi.org/project/bertopic/) — v0.17.4, Python >=3.10 confirmed
- [Celery PyPI](https://pypi.org/project/celery/) — v5.6.2, Python >=3.9 confirmed
- [Playwright Python PyPI](https://pypi.org/project/playwright/) — v1.58.0 confirmed

### Secondary (MEDIUM confidence)
- [Celery best practices](https://denibertovic.com/posts/celery-best-practices/) — task organization patterns
- [Async Python Functions with Celery (2025)](https://streamhacker.com/2025/09/22/async-python-functions-with-celery/) — `asyncio.run()` vs pool patterns
- [FSD official docs](https://feature-sliced.design/) — layer definitions adapted to Python context

### Tertiary (LOW confidence)
- BERTopic corpus performance characteristics at scale — no authoritative source found; estimate based on library documentation examples

---
*Research completed: 2026-03-21*
*Ready for roadmap: yes*

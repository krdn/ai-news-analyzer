# Feature Landscape

**Domain:** Python monolith → FSD modular refactoring (Korean news sentiment analysis platform)
**Researched:** 2026-03-21
**Source project analyzed:** `/home/gon/projects/n8n/news-sentiment-analyzer2/` (21K lines, 29 phases)

---

## Context: What We're Refactoring

The source project is a working, production system with:

- `dashboard/app.py`: 4,388 lines, 48 functions — UI, data loading, business logic, and DB queries all mixed
- `worker/tasks.py`: 1,260 lines, 19 functions — Celery tasks with inline DB save helpers, `asyncio.run()` bridges, and repeated sentiment analysis patterns per data source
- `database/models.py`: 14 SQLAlchemy models — `sentiment_score`, `sentiment_label`, `analysis_model` columns duplicated across 8 models with no shared mixin
- Rate limiter logic: Twitter (144 lines) and Instagram (128 lines) implemented separately with different interfaces
- `conftest.py`: SQLite in-memory fixtures scoped to session level but creating tables per function — fine for now but fragile at scale

**Goal of refactoring:** Not add features — restructure so the existing 21K lines are maintainable, testable, and extensible via FSD layer discipline.

---

## Table Stakes

These are the mandatory outcomes for the refactoring to be considered successful. Missing any one means the project is still a monolith.

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| **FSD layer enforcement** — `app → features → entities → shared` import direction only | Without this, FSD is just renamed folders | Med | Use `__init__.py` public APIs + lint rule or CI check |
| **Shared DB session factory** in `shared/db/` | Currently duplicated across `tasks.py` (`db_session.get_session()`) and `app.py` (`SessionLocal()`) — two different patterns for the same thing | Low | `shared/db/session.py` replaces both |
| **Unified SentimentMixin** for SQLAlchemy models | `sentiment_score`, `sentiment_label`, `analysis_model` columns appear on 8 of 14 models with no shared definition | Low | SQLAlchemy `declared_attr` mixin in `shared/db/mixins.py` |
| **Entity models in `entities/`** — one entity per data source domain | 14 tables split across 5 source domains (news, youtube, twitter, instagram, community) + 4 system models (IssueAlert, Press, SearchHistory, UserPreferences) | Med | Each entity exposes models via `index.py` public API |
| **Feature modules in `features/`** — one feature per collector/analyzer domain | 5 collectors + sentiment analyzer + keyword extractor + topic modeler = 8+ features | Med | `features/news/`, `features/youtube/`, `features/twitter/`, `features/instagram/`, `features/community/`, `features/sentiment/`, `features/keywords/`, `features/topics/` |
| **Streamlit multipage structure** — each tab becomes a page under `app/pages/` | `app.py` has 5 tab targets (뉴스, YouTube, Twitter, Instagram, 커뮤니티) all in one file | Med | Streamlit native multipage: `pages/` directory with numbered files |
| **Celery tasks split by domain** — one `tasks.py` per feature, not a single 1,260-line god file | Single `tasks.py` imports all 5 collectors, 14 models, and 3 analyzers | Med | `features/news/tasks.py`, `features/youtube/tasks.py`, etc. |
| **Unified rate limiter** in `shared/` | Twitter RateLimiter and Instagram InstagramRateLimiter are parallel implementations with incompatible interfaces — fixing a bug requires fixing it twice | Med | `shared/rate_limit/base.py` + source-specific config |
| **Async/sync boundary isolation** | `asyncio.run()` called inside Celery tasks (sync context) is fragile and can conflict with running event loops | High | Each feature's `api/` layer owns the `asyncio.run()` wrapper, not the task itself |
| **Test fixtures in `shared/tests/`** | `conftest.py` only creates `Article` and `Comment` tables — tests for YouTube, Twitter, Instagram models are missing or broken | Low | Shared `conftest.py` that creates all 14 tables; fixture per entity in corresponding `entities/<name>/tests/` |
| **Docker Compose preserved** | Production deployment at 192.168.0.5 must not break — `docker-compose.yml` and `docker-compose.prod.yml` must remain functional | Low | Only path changes inside container; entry points update |

---

## Differentiators

Patterns that go beyond "just moving files" and make the refactored codebase significantly better. These are not required for correctness but make future development substantially easier.

| Feature | Value Proposition | Complexity | Notes |
|---------|-------------------|------------|-------|
| **Repository pattern per entity** | Currently all DB queries are inline in `app.py` and `tasks.py`. A repository layer (`entities/article/api.py`) means dashboard and tasks both call `article_repo.find_by_query()` — testable without Celery | High | Not in FSD spec but fits Python data pipeline well; implement as `api/` inside each entity slice |
| **Celery task progress protocol** | All tasks use `self.update_state(state='PROGRESS', meta={...})` but with inconsistent `meta` schemas (some have `progress`, some have `current`/`total`). A `shared/celery/progress.py` dataclass makes the dashboard progress bars reliable | Low | Shared `TaskProgress` dataclass with `status`, `current`, `total`, `progress` fields |
| **`@st.cache_data` TTL centralization** | `app.py` has `CACHE_TTL_SECONDS = 60` but then uses `CACHE_TTL_SECONDS * 60` (1 hour) for press list — inconsistent. Move cache config to `shared/config/cache.py` | Low | Single `CacheConfig` with `DEFAULT_TTL`, `PRESS_TTL`, `STATS_TTL` |
| **Sentiment column normalization via Mixin** | 8 models each define `sentiment_score/label/analysis_model` independently. A `SentimentMixin` + `KeywordMixin` for `Tweet.keywords` and `InstagramPost.keywords` reduces model duplication and makes cross-source sentiment queries uniform | Low | SQLAlchemy `declared_attr` mixin; no DB migration required |
| **Batch save helper abstraction** | `save_comments_to_db`, `save_youtube_comments_to_db`, and `save_instagram_comments_to_db` are near-identical: extract texts, batch analyze, bulk insert. A `shared/db/bulk_save.py` generic function accepts model class + text extractor + sentiment fields | High | Reduces 300+ lines to one generic function; requires careful typing |
| **Feature-level conftest factories** | Instead of `conftest.py` with hardcoded `Article` fixture, each entity gets a factory function (`make_article(...)`, `make_tweet(...)`) in `entities/<name>/tests/factories.py` — composable test data | Med | Inspired by `factory_boy` pattern; no dependency required |
| **Multipage state isolation** | Current `app.py` puts all `st.session_state` keys in one namespace, causing key collisions when tabs share widget names. Each page module defines its own `PAGE_STATE_PREFIX` constant | Low | Prevents hidden bugs when two pages use the same `query_input` key |

---

## Anti-Features

Things to deliberately NOT do during this refactoring pass.

| Anti-Feature | Why Avoid | What to Do Instead |
|--------------|-----------|-------------------|
| **DB schema changes** | 14 production tables with live data at 192.168.0.5. Any column rename or type change risks production data loss | Keep all `__tablename__` values and column names identical; add mixin at ORM layer only |
| **Changing ML models or inference logic** | KoELECTRA/KcBERT model loading is correct and tested across 29 phases. Refactoring the inference layer risks silent accuracy regressions | Move `SentimentAnalyzer` class verbatim to `features/sentiment/model/analyzer.py`; do not alter `analyze()` / `analyze_batch()` signatures |
| **Merging Celery task logic with analysis logic** | It's tempting to "clean up" a task by inlining the analyzer directly. Doing so re-creates the coupling problem. | Tasks call feature `api/` functions; analyzers stay in feature `model/` |
| **Converting Streamlit to React/Next.js** | Explicitly out of scope per PROJECT.md. Streamlit multipage is sufficient for the refactoring goal | Use Streamlit's native `pages/` directory |
| **Replacing pip + requirements.txt with poetry/uv** | Stated as "추후 고려" in PROJECT.md. Mid-refactoring toolchain changes introduce unnecessary risk | Keep `requirements.txt`; note as post-refactor task |
| **Introducing FastAPI or REST API layer** | No current consumer. Would require building new client code in Streamlit and Celery simultaneously | Shared DB session factory is sufficient for direct access |
| **Removing `asyncio.run()` in Celery tasks** | Playwright crawlers are async-native. Removing `asyncio.run()` would require either making Celery async (experimental) or rewriting crawlers as sync | Isolate the `asyncio.run()` wrapper in one place per feature's `api/` layer; do not propagate it |
| **Combining all entities into one `models.py`** | The current flat `models.py` is already a known pain point. Moving to FSD means each entity owns its models file | `entities/article/model/models.py`, `entities/youtube/model/models.py`, etc. |
| **Over-engineering shared utilities** | `shared/` should contain only code used by 3+ features. Premature abstraction during refactoring creates coupling under a different name | If a utility is only used by one feature, it stays in that feature's `lib/` |

---

## Feature Dependencies

```
shared/db/session.py
  required by → all entities (model creation), all features (queries)

shared/db/mixins.py (SentimentMixin)
  required by → entities/article, entities/comment, entities/youtube,
                entities/twitter, entities/instagram, entities/community

shared/rate_limit/base.py
  required by → features/twitter/api, features/instagram/api

shared/celery/progress.py (TaskProgress)
  required by → all features/*/tasks.py

entities/*/model/models.py
  required by → features/*/api (DB queries), features/*/tasks (bulk save)

features/sentiment/model/analyzer.py
  required by → features/news/tasks, features/youtube/tasks,
                features/twitter/tasks, features/instagram/tasks,
                features/community/tasks

features/*/tasks.py
  required by → app/pages/* (Celery task dispatch via celery_app)

app/pages/home.py
  depends on → all feature stats queries (via entity repositories)
```

**Critical path for implementation order:**

1. `shared/` layer (no upstream dependencies)
2. `entities/` layer (depends only on `shared/`)
3. `features/` layer (depends on `shared/` and `entities/`)
4. `app/` layer (depends on `features/` and Celery task interfaces)

---

## MVP Recommendation

For the first milestone, prioritize:

1. **`shared/` foundation** — DB session, SentimentMixin, Celery progress protocol, unified rate limiter skeleton. Everything else depends on this and it has zero dependencies itself.
2. **`entities/` models** — Move 14 models from flat `models.py` into domain-sliced entity packages. No logic changes; just structural move with mixin applied.
3. **`features/news/`** — The primary data source. Establishes the template pattern (collector, tasks, api) that all other features follow.
4. **`app/pages/news.py`** — Validate the Streamlit multipage pattern works against the new feature structure before committing to it for all 5 pages.

Defer to later milestones:
- `features/twitter/` and `features/instagram/` — most complex collectors; batch save abstraction should be proven on `news` first
- `features/topics/` (BERTopic) — heaviest ML dependency; validate lighter features first
- `reporter/` (PDF generation) — peripheral feature; migrate last to reduce risk surface during core restructure
- `shared/db/bulk_save.py` generic abstraction — implement after at least 2 concrete `save_*_to_db` functions are migrated; abstract from real examples not from the source

---

## Phase-Specific Complexity Flags

| Phase Topic | Complexity Driver | Mitigation |
|-------------|-------------------|------------|
| Entity migration (14 models) | SQLAlchemy `relationship()` cross-references between entity packages break if moved naively | Use string-based forward references (`"Article"`) or consolidate Base in `shared/db/base.py` |
| Celery task splitting | `tasks.py` has module-level imports of all collectors — circular import risk when features import from each other | Feature tasks must only import from the same feature's `api/` and `shared/`; never from other features |
| Streamlit multipage state | `st.session_state` is global; key collisions between pages are silent bugs | Page-specific prefix convention enforced from day one |
| Async/sync bridge | `asyncio.run()` in Celery can raise `RuntimeError: This event loop is already running` in some environments | Each feature wraps its own `run_async()` helper; consider `nest_asyncio` as a fallback |
| Test migration | Current `conftest.py` creates tables via `Base.metadata.create_all()` — after models split to entity packages, `Base` must be imported from all entity packages before `create_all()` | `shared/tests/conftest.py` imports all entity model modules explicitly before calling `create_all()` |

---

## Sources

- Direct analysis of `/home/gon/projects/n8n/news-sentiment-analyzer2/src/` (21,000 lines across 7 modules)
- `dashboard/app.py` (4,388 lines, 48 functions analyzed)
- `worker/tasks.py` (1,260 lines, 19 functions/tasks analyzed)
- `database/models.py` (324 lines, 14 models analyzed)
- `tests/conftest.py` (46 lines, fixture scope analyzed)
- `collector/twitter/rate_limiter.py`, `collector/instagram/rate_limiter.py` — duplication verified
- `/home/gon/projects/ai-news-analyzer/.planning/PROJECT.md` — requirements and constraints
- Confidence: HIGH for all findings (sourced from direct code analysis, not training data)

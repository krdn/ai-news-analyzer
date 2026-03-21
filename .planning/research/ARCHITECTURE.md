# Architecture Patterns: Python FSD for News Sentiment Analyzer

**Domain:** Data collection + ML analysis + Streamlit dashboard platform
**Researched:** 2026-03-21
**Confidence:** HIGH (based on direct codebase analysis of source project + verified Streamlit multipage docs)

---

## Overview: FSD Adapted for Python

FSD (Feature-Sliced Design) is a frontend pattern originating from React/JavaScript ecosystems. Directly applying its terminology to Python requires deliberate mapping. The core principle — unidirectional dependency flow, domain isolation, and shared infrastructure — translates well to Python when interpreted through Clean Architecture lenses.

**The key insight for this project:** FSD's layers map cleanly onto the pipeline stages already present in the source project. The migration is about enforcing boundaries that currently bleed into each other (app.py contains DB queries, tasks.py contains duplicate save logic, rate limiters are duplicated per collector).

**Dependency direction (strict):**
```
app/ → features/ → entities/ → shared/
```
No layer may import from a layer above it. `shared/` has zero internal project imports.

---

## Layer Definitions (Python FSD)

### Layer 1: `shared/` — Infrastructure primitives

Zero business logic. Zero awareness of features or entities.

| Segment | Contents | Maps from source |
|---------|----------|-----------------|
| `shared/db/` | SQLAlchemy engine, `SessionLocal`, `get_session()`, `init_db()` | `src/database/session.py` |
| `shared/config/` | `Settings` (pydantic-settings), env var loading | Scattered `.env` reads |
| `shared/rate_limiter/` | Generic `RateLimiter` class (async, sliding window) | `twitter/rate_limiter.py` + `instagram/rate_limiter.py` (merged) |
| `shared/http/` | Playwright browser factory, async HTTP client helpers | `src/collector/crawler.py` base |
| `shared/utils/` | Korean number parsing (`parse_korean_number`), datetime helpers | Scattered helpers in `tasks.py` |
| `shared/logging/` | Structured logging setup | Scattered `print()` calls |

**Build this first.** Every other layer depends on it.

---

### Layer 2: `entities/` — Business domain models

Pure data definitions. SQLAlchemy ORM models + Pydantic schemas. No collection logic, no analysis logic.

Each entity slice has:
```
entities/<name>/
├── model.py      # SQLAlchemy ORM class (maps to existing DB table)
├── schema.py     # Pydantic input/output schemas (for type safety)
└── __init__.py   # Public API: model class, schema classes only
```

| Entity | DB Table | Source |
|--------|----------|--------|
| `entities/article/` | `articles` | `Article`, `Comment` models |
| `entities/youtube/` | `youtube_videos`, `youtube_comments` | `YoutubeVideo`, `YoutubeComment` models |
| `entities/community/` | `community_posts` | `CommunityPost` model |
| `entities/twitter/` | `tweets`, `twitter_accounts` | `Tweet`, `TwitterAccount` models |
| `entities/instagram/` | `instagram_posts`, `instagram_accounts`, `instagram_comments` | `InstagramAccount`, `InstagramPost`, `InstagramComment` models |
| `entities/alert/` | `issue_alerts` | `IssueAlert` model |
| `entities/press/` | `press` | `Press` model |
| `entities/user/` | `search_history`, `user_preferences` | `SearchHistory`, `UserPreferences` models |

**Important:** The `sentiment_score`, `sentiment_label`, `analysis_model` pattern is repeated across 8 entity models. Do NOT merge these into a shared mixin in Phase 1 — preserve the existing column structure for DB compatibility. Extract to a `SentimentMixin` in a later cleanup phase only if all tests pass.

**Build second**, after `shared/`.

---

### Layer 3: `features/` — Domain operations

Where work happens. Each feature slice owns one complete domain operation: collect, analyze, report. Features call `entities/` for model access and `shared/` for infrastructure.

**Features may not import from other features.** If Feature A needs data from Feature B's domain, it queries `entities/` directly.

#### Collector features (5 data sources):

```
features/collect_naver/
├── crawler.py        # NaverNewsParser, NewsCrawler
├── searcher.py       # NewsSearcher
├── press.py          # press_list sync fetch
├── repository.py     # save_article_to_db, save_comments_to_db  ← moved from tasks.py
└── __init__.py       # Public: collect_naver_news(query, count) -> CollectionResult

features/collect_youtube/
├── searcher.py       # YouTubeSearcher
├── scraper.py        # YouTubeCommentScraper
├── repository.py     # save_video_to_db, save_youtube_comments_to_db ← moved from tasks.py
└── __init__.py       # Public: collect_youtube(query) -> CollectionResult

features/collect_twitter/
├── collector.py      # TwitterCollector (graphql_client, stealth, token_manager)
├── repository.py     # save_tweets_to_db ← moved from tasks.py
└── __init__.py       # Public: collect_twitter(query) -> CollectionResult

features/collect_instagram/
├── collector.py      # InstagramCollector (session_manager, config)
├── repository.py     # save_instagram_to_db ← moved from tasks.py
└── __init__.py       # Public: collect_instagram(query) -> CollectionResult

features/collect_community/
├── collector.py      # DCInsideCollector
├── repository.py     # save_community_to_db ← moved from tasks.py
└── __init__.py       # Public: collect_community(query) -> CollectionResult
```

**Key design decision:** Each collector feature owns its own `repository.py`. The duplicate `save_*_to_db` functions scattered across `tasks.py` (currently 19 functions, 400+ lines of DB save logic) move here. The Celery task then calls `feature.collect_X(query)` — a single line — instead of orchestrating the entire pipeline itself.

#### Analysis features:

```
features/analyze_sentiment/
├── analyzer.py       # SentimentAnalyzer (KoELECTRA/Ollama)
├── batch.py          # analyze_batch() helper
└── __init__.py       # Public: analyze_text(text, model) -> SentimentResult
                      #         analyze_batch(texts, model) -> list[SentimentResult]

features/analyze_keywords/
├── extractor.py      # KeywordExtractor (KeyBERT)
└── __init__.py       # Public: extract_keywords(text, top_n) -> list[str]

features/analyze_topics/
├── modeler.py        # BERTopic topic modeling
├── cache.py          # model persistence
└── __init__.py       # Public: run_topic_modeling(source, date_range) -> TopicResult

features/analyze_trends/
├── detector.py       # check_and_save_trends, spike detection
└── __init__.py       # Public: detect_trends(source) -> list[IssueAlert]
```

#### Supporting features:

```
features/report_pdf/
├── generator.py      # PDF evidence report generation
└── __init__.py       # Public: create_evidence_report(data) -> bytes

features/schedule_tasks/
├── celery_app.py     # Celery app initialization
├── tasks_naver.py    # perform_news_collection task ← split from tasks.py
├── tasks_youtube.py  # perform_youtube_collection task ← split from tasks.py
├── tasks_twitter.py  # perform_twitter_collection task ← split from tasks.py
├── tasks_instagram.py # perform_instagram_collection task ← split from tasks.py
├── tasks_community.py # perform_community_collection task ← split from tasks.py
├── tasks_analysis.py  # perform_topic_modeling task ← split from tasks.py
└── __init__.py        # Public: all task references for app/ import
```

**Celery task anatomy after refactor:**
```python
# features/schedule_tasks/tasks_naver.py
@celery_app.task(bind=True)
def perform_news_collection(self, query: str, count: int = 10):
    from features.collect_naver import collect_naver_news
    from features.analyze_sentiment import analyze_batch
    result = collect_naver_news(query, count)  # handles collection + DB save
    return result.to_dict()
```

The task file shrinks from 1,261 lines to ~30 lines per domain task file. Business logic lives in the feature, not the task.

**Build third**, collector features before analysis features (analysis depends on having data).

---

### Layer 4: `app/` — Entry points and composition

Orchestrates features. Contains no business logic. Three runtime contexts live here:

#### 4a. Streamlit Dashboard

```
app/dashboard/
├── main.py                   # st.navigation() router — entrypoint for Streamlit
├── pages/
│   ├── 01_overview.py        # 메인 대시보드 (감성 트렌드 요약)
│   ├── 02_naver.py           # 네이버 뉴스 탭
│   ├── 03_youtube.py         # 유튜브 탭
│   ├── 04_twitter.py         # 트위터 탭
│   ├── 05_instagram.py       # 인스타그램 탭
│   ├── 06_community.py       # 커뮤니티 탭
│   ├── 07_topics.py          # 토픽 모델링 탭
│   ├── 08_alerts.py          # 이슈 알림 탭
│   └── 09_settings.py        # 설정 (폰트, 사용자 설정)
└── components/               # Shared Streamlit UI components
    ├── sentiment_chart.py    # 재사용 감성 차트
    ├── keyword_cloud.py      # 워드클라우드
    ├── collection_control.py # 수집 시작/정지 버튼 + Celery 상태
    └── notification_bar.py   # 알림 표시
```

**Streamlit page contract:** Each page file calls features only. No direct DB queries in page files.
```python
# app/dashboard/pages/02_naver.py
from features.collect_naver import get_articles_for_display  # ← feature call only
from app.dashboard.components.sentiment_chart import render_sentiment_chart

articles = get_articles_for_display(query=st.session_state.keyword)
render_sentiment_chart(articles)
```

The existing `app.py` (4,389 lines, 48 functions) splits along natural boundaries visible in the current tabs structure. The `@st.cache_data` and `@st.cache_resource` decorators move into the feature-level query functions.

#### 4b. Celery worker entrypoint

```
app/worker/
└── worker.py    # import features.schedule_tasks — triggers task autodiscovery
```

```python
# app/worker/worker.py
from features.schedule_tasks import celery_app
from features.schedule_tasks import (
    tasks_naver, tasks_youtube, tasks_twitter,
    tasks_instagram, tasks_community, tasks_analysis,
)
```

#### 4c. CLI / scripts

```
app/cli/
├── crawl.py     # python -m app.cli.crawl naver "검색어"
└── migrate.py   # DB migration runner
```

---

## Complete Directory Tree

```
src/
├── shared/
│   ├── db/
│   │   ├── session.py          # SessionLocal, get_session, init_db
│   │   └── __init__.py
│   ├── config/
│   │   ├── settings.py         # pydantic-settings Settings class
│   │   └── __init__.py
│   ├── rate_limiter/
│   │   ├── limiter.py          # Generic async RateLimiter (merged from twitter + instagram)
│   │   └── __init__.py
│   ├── http/
│   │   ├── browser.py          # Playwright factory
│   │   └── __init__.py
│   ├── utils/
│   │   ├── korean.py           # parse_korean_number, korean datetime helpers
│   │   └── __init__.py
│   └── logging/
│       └── setup.py
│
├── entities/
│   ├── article/
│   │   ├── model.py            # Article, Comment SQLAlchemy models
│   │   ├── schema.py           # ArticleSchema, CommentSchema (Pydantic)
│   │   └── __init__.py
│   ├── youtube/
│   ├── community/
│   ├── twitter/
│   ├── instagram/
│   ├── alert/
│   ├── press/
│   └── user/
│
├── features/
│   ├── collect_naver/
│   ├── collect_youtube/
│   ├── collect_twitter/
│   ├── collect_instagram/
│   ├── collect_community/
│   ├── analyze_sentiment/
│   ├── analyze_keywords/
│   ├── analyze_topics/
│   ├── analyze_trends/
│   ├── report_pdf/
│   └── schedule_tasks/
│
└── app/
    ├── dashboard/
    │   ├── main.py
    │   ├── pages/
    │   └── components/
    ├── worker/
    │   └── worker.py
    └── cli/
        └── crawl.py
```

---

## Component Boundaries and Communication

### What talks to what

| Consumer | Provider | Via |
|----------|----------|-----|
| `app/dashboard/pages/` | `features/*` | Direct Python import, feature public API |
| `app/dashboard/pages/` | `features/schedule_tasks/` | Celery `delay()` call for async collection |
| `app/worker/` | `features/schedule_tasks/` | Import for autodiscovery |
| `features/collect_*/` | `entities/*/model.py` | SQLAlchemy query via `shared/db/get_session()` |
| `features/collect_*/` | `shared/rate_limiter/` | `RateLimiter` instance |
| `features/collect_*/` | `shared/http/browser.py` | Playwright browser |
| `features/analyze_*/` | `entities/*/model.py` | Read content, write results |
| `features/schedule_tasks/` | `features/collect_*/` | Calls collection feature |
| `features/schedule_tasks/` | `features/analyze_*/` | Calls analysis feature |
| Any `features/` | `shared/db/` | DB session |
| Any `features/` | `shared/config/` | Settings |

### Explicitly forbidden

| Forbidden | Why |
|-----------|-----|
| `entities/` importing from `features/` | Breaks unidirectional dependency |
| `shared/` importing from `entities/` or `features/` | shared is infrastructure only |
| `app/dashboard/pages/` querying DB directly | Pages should call features |
| `features/collect_naver/` importing from `features/analyze_sentiment/` | Feature-to-feature coupling |
| Two feature slices sharing mutable state | Use entities layer as shared state via DB |

---

## Data Flow

### Collection pipeline

```
User (Dashboard) → app/dashboard/pages/02_naver.py
    └─→ features/schedule_tasks/tasks_naver.perform_news_collection.delay(query)
            └─→ [Redis queue] → Celery worker picks up
                    └─→ features/collect_naver.collect_naver_news(query)
                            ├─→ shared/http/browser.py (Playwright)
                            ├─→ shared/rate_limiter/ (throttle)
                            ├─→ entities/article/model.py (Article, Comment)
                            └─→ shared/db/session.py (save to PostgreSQL)
```

### Analysis pipeline

```
[After collection completes] OR [Celery beat schedule]
    └─→ features/schedule_tasks/tasks_analysis.perform_topic_modeling.delay()
            └─→ features/analyze_topics.run_topic_modeling()
                    └─→ entities/*/model.py (read texts from DB)
                    └─→ features/analyze_sentiment.analyze_batch(texts)
                    └─→ shared/db/session.py (write results)
```

### Dashboard read path

```
User navigates to page → app/dashboard/pages/02_naver.py
    └─→ features/collect_naver.get_articles_for_display(query, filters)
            └─→ entities/article/model.py (SQLAlchemy query)
            └─→ shared/db/session.py
    └─→ app/dashboard/components/sentiment_chart.render_sentiment_chart(data)
```

---

## Async/Sync Boundary

This is the single most critical architectural constraint in this project.

**Current problem:** Celery tasks (sync) call `asyncio.run(async_crawler())`. This pattern is fragile and breaks when an event loop is already running.

**FSD solution — explicit boundary at feature entry points:**

```python
# features/collect_naver/__init__.py  ← sync wrapper (public API for Celery)
def collect_naver_news(query: str, count: int) -> CollectionResult:
    return asyncio.run(_collect_naver_news_async(query, count))

# features/collect_naver/crawler.py  ← async internals (private)
async def _collect_naver_news_async(query: str, count: int) -> CollectionResult:
    async with browser_context() as browser:
        ...
```

**Rules:**
- `features/collect_*/` public API (`__init__.py`) is always **sync** (Celery-compatible)
- Internal crawler/scraper code is **async** (Playwright-compatible)
- `app/dashboard/` calls features synchronously (Streamlit is sync)
- Never use `asyncio.run()` inside an existing event loop

---

## Streamlit Multipage Mapping

The source `app.py` has 48 functions covering approximately 8-9 logical "tabs". The recommended Streamlit structure uses `st.navigation` (preferred over `pages/` directory per current Streamlit docs).

| Current section in app.py | New page file | Features called |
|---------------------------|---------------|-----------------|
| 메인 대시보드 탭 | `pages/01_overview.py` | analyze_trends, collect_naver, collect_youtube |
| 뉴스 탭 | `pages/02_naver.py` | collect_naver |
| YouTube 탭 | `pages/03_youtube.py` | collect_youtube |
| Twitter 탭 | `pages/04_twitter.py` | collect_twitter |
| Instagram 탭 | `pages/05_instagram.py` | collect_instagram |
| 커뮤니티 탭 | `pages/06_community.py` | collect_community |
| 토픽 분석 탭 | `pages/07_topics.py` | analyze_topics |
| 이슈 알림 탭 | `pages/08_alerts.py` | analyze_trends |
| 설정 탭 | `pages/09_settings.py` | entities/user |

**`app/dashboard/main.py` role:** Router only. Calls `st.navigation()`, sets page config, renders shared components (notification bar, user preferences). No business logic.

**`@st.cache_data` placement:** Move from `app.py` to feature-level query functions. This is the correct FSD placement because caching is part of the data access contract, not the UI.

```python
# features/collect_naver/repository.py
@st.cache_data(ttl=60)
def get_articles_for_display(query: str, limit: int = 100) -> list[ArticleSchema]:
    ...
```

Note: `@st.cache_data` in features is acceptable because Streamlit is the runtime. It does not create coupling to Streamlit internals — only to a caching decorator.

---

## Celery Worker Mapping

The source `tasks.py` (1,261 lines, 19 functions) currently mixes:
1. Celery task definitions (`@celery_app.task`)
2. DB save helpers (`save_article_to_db`, `save_video_to_db`, etc. — ~400 lines)
3. Data transformation logic (`_parse_likes`, Korean number parsing — ~100 lines)

**FSD redistribution:**

| Source location | Destination |
|----------------|-------------|
| `save_article_to_db()`, `save_comments_to_db()` | `features/collect_naver/repository.py` |
| `save_video_to_db()`, `save_youtube_comments_to_db()` | `features/collect_youtube/repository.py` |
| `save_tweets_to_db()` | `features/collect_twitter/repository.py` |
| `save_instagram_to_db()` | `features/collect_instagram/repository.py` |
| `_parse_likes()` | `shared/utils/korean.py` |
| `@celery_app.task perform_news_collection` | `features/schedule_tasks/tasks_naver.py` |
| `@celery_app.task perform_youtube_collection` | `features/schedule_tasks/tasks_youtube.py` |
| `@celery_app.task perform_twitter_collection` | `features/schedule_tasks/tasks_twitter.py` |
| `@celery_app.task perform_instagram_collection` | `features/schedule_tasks/tasks_instagram.py` |
| `@celery_app.task perform_topic_modeling` | `features/schedule_tasks/tasks_analysis.py` |

Each task file after split: ~30-50 lines (task definition + one feature call).

**Celery autodiscovery config:**
```python
# shared/config/celery.py
celery_app.conf.update(
    include=[
        'features.schedule_tasks.tasks_naver',
        'features.schedule_tasks.tasks_youtube',
        'features.schedule_tasks.tasks_twitter',
        'features.schedule_tasks.tasks_instagram',
        'features.schedule_tasks.tasks_community',
        'features.schedule_tasks.tasks_analysis',
    ]
)
```

---

## Suggested Build Order (Phase Dependencies)

```
Phase 1: shared/ layer
    - shared/db/ (session, init_db)
    - shared/config/ (Settings)
    - shared/rate_limiter/ (merged from twitter + instagram)
    - shared/http/ (browser factory)
    - shared/utils/ (korean helpers)
    Blocker: Nothing. Build first.

Phase 2: entities/ layer
    - entities/article/, entities/youtube/, entities/community/
    - entities/twitter/, entities/instagram/
    - entities/alert/, entities/press/, entities/user/
    Blocker: Phase 1 (needs shared/db/)

Phase 3: Core analysis features
    - features/analyze_sentiment/
    - features/analyze_keywords/
    Blocker: Phase 2 (needs entities for result storage)
    Note: These can be tested standalone with test fixtures

Phase 4: Collector features (5 sources)
    - features/collect_naver/ (highest priority, most-used)
    - features/collect_youtube/
    - features/collect_community/
    - features/collect_twitter/
    - features/collect_instagram/
    Blocker: Phase 1 (shared/http, shared/rate_limiter) + Phase 2 (entities)
    Note: Collector features can be parallelized

Phase 5: Celery task splitting
    - features/schedule_tasks/ (6 task files from 1 tasks.py)
    Blocker: Phase 3 + Phase 4

Phase 6: Advanced analysis
    - features/analyze_topics/ (BERTopic)
    - features/analyze_trends/ (spike detection)
    Blocker: Phase 4 (needs collected data in entities)

Phase 7: Dashboard split
    - app/dashboard/main.py (router)
    - app/dashboard/pages/* (9 pages)
    - app/dashboard/components/* (shared UI)
    Blocker: Phase 3-6 (all features must exist before pages)
    Critical: Split app.py last — it is the highest-risk file

Phase 8: Report + infrastructure
    - features/report_pdf/
    - Docker Compose reconfiguration
    - app/cli/ (scripts)
    Blocker: All above phases
```

**Why dashboard comes last:** The 4,389-line `app.py` is the most complex file. It currently integrates all other components. Building features first means the dashboard split has stable, tested feature APIs to call, rather than having to refactor everything simultaneously.

---

## Anti-Patterns to Avoid

### Anti-Pattern 1: God feature
**What:** A single `features/analysis/` that contains all sentiment + keyword + topic modeling logic.
**Why bad:** 3 distinct concerns that evolve independently. Topic modeling (BERTopic) can be disabled without affecting sentiment.
**Instead:** One feature per analysis type.

### Anti-Pattern 2: Direct DB queries in pages
**What:** `db = SessionLocal(); db.query(Article)...` inside a Streamlit page file.
**Why bad:** Current `app.py` pattern. Breaks separation, makes pages untestable.
**Instead:** All DB access through feature functions. Pages only render.

### Anti-Pattern 3: Circular imports via entities
**What:** `entities/article/model.py` imports from `features/analyze_sentiment/`.
**Why bad:** Entities layer must be importable without loading ML models.
**Instead:** Analysis results written to entity columns, but entities do not know about analyzers.

### Anti-Pattern 4: Celery task as orchestrator
**What:** `perform_news_collection` task directly instantiates crawlers, calls analyzers, saves to DB.
**Why bad:** Current state of `tasks.py`. Any change to collection logic requires modifying the task file.
**Instead:** Task calls `features/collect_naver.collect_naver_news()` — a single function.

### Anti-Pattern 5: Shared mutable RateLimiter singleton across features
**What:** Single `RateLimiter` instance shared by Twitter and Instagram collectors.
**Why bad:** Rate limit configuration differs (Twitter: 300/hour, Instagram: different thresholds). Sharing creates interference.
**Instead:** Each collector feature instantiates its own `RateLimiter` with domain-specific config from `shared/config/`.

---

## Scalability Considerations

| Concern | Current (21K lines, 1 tasks.py) | After FSD |
|---------|--------------------------------|-----------|
| Adding 6th data source | Modify tasks.py + app.py (both 1000+ line files) | Add new `features/collect_x/` slice, add one page |
| Changing ML model | Modify `analyzer/sentiment.py` used everywhere | Change `features/analyze_sentiment/` only |
| Dashboard performance | All DB queries in app.py, hard to optimize | Cache at feature level, pages stay clean |
| Celery worker scaling | Single worker queue for all tasks | Separate queues per domain task (Celery best practice) |
| Testing | Tests must load entire app stack | Each feature testable in isolation |

---

## Sources

- Streamlit multipage docs (current): https://docs.streamlit.io/develop/concepts/multipage-apps/overview
- Celery best practices: https://denibertovic.com/posts/celery-best-practices/
- Clean Architecture in Python: https://thinhdanggroup.github.io/python-code-structure/
- FSD official (frontend origin): https://feature-sliced.design/
- Source project direct analysis: `/home/gon/projects/n8n/news-sentiment-analyzer2/src/`
  - `database/models.py` — 14 tables, 323 lines
  - `worker/tasks.py` — 1,261 lines, 19 functions, duplicate save logic
  - `dashboard/app.py` — 4,389 lines, 48 functions
  - `collector/twitter/rate_limiter.py` + `collector/instagram/rate_limiter.py` — duplicate implementations

# Roadmap: AI News Analyzer

## Overview

기존 21,000줄의 news-sentiment-analyzer2를 FSD(Feature-Sliced Design) 아키텍처로 완전 재구조화한다. 의존성 방향이 결정하는 엄격한 순서로 진행한다: shared 인프라 → entities 도메인 모델 → 분석 기능 → 수집기 → Celery 태스크 분리 → 고급 분석 → 대시보드 분할 → 리포팅/인프라. 각 페이즈는 앞 페이즈가 없으면 시작할 수 없는 진짜 의존성을 가진다.

## Phases

**Phase Numbering:**
- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [ ] **Phase 1: Shared Infrastructure** - 모든 모듈이 의존하는 공통 인프라 레이어 구축
- [ ] **Phase 2: Entity Layer** - 14개 DB 테이블을 FSD entities/로 분리 이관
- [ ] **Phase 3: Core Analysis Features** - 감성분석/키워드 추출을 features/로 이관
- [ ] **Phase 4: Collector Features** - 5개 데이터 소스 수집기를 features/로 이관
- [ ] **Phase 5: Celery Task Split** - 1,261줄 tasks.py를 도메인별로 분리
- [ ] **Phase 6: Advanced Analysis Features** - 토픽 모델링/트렌드/욕설 필터 이관
- [ ] **Phase 7: Dashboard Split** - 4,389줄 app.py를 멀티페이지 구조로 분할
- [ ] **Phase 8: Reporting and Infrastructure** - PDF 리포트, Docker, CI/CD, 테스트 재구성

## Phase Details

### Phase 1: Shared Infrastructure
**Goal**: 모든 레이어가 import할 수 있는 공통 인프라가 shared/에 존재하고, DB 세션/Rate Limiter/Playwright/Celery 설정이 단일 정의를 가진다
**Depends on**: Nothing (first phase)
**Requirements**: FOUND-01, FOUND-02, FOUND-03, FOUND-04, FOUND-05, FOUND-06, FOUND-07, FOUND-08
**Success Criteria** (what must be TRUE):
  1. `from shared.db.session import get_session`으로 DB 세션을 얻을 수 있고, 중복 session factory가 없다
  2. `SentimentMixin`을 import하면 sentiment_score/sentiment_label/analysis_model 컬럼이 자동으로 포함된다
  3. `BaseRateLimiter`를 상속한 InMemoryRateLimiter와 RedisRateLimiter가 동작하고, Twitter/Instagram이 이를 사용한다
  4. `pyproject.toml` editable install 후 `from shared.config.settings import settings`가 sys.path 조작 없이 동작한다
  5. FSD 의존성 방향(app→features→entities→shared)이 강제되어, shared에서 features를 import하면 lint 오류가 발생한다
**Plans**: TBD

### Phase 2: Entity Layer
**Goal**: 14개 SQLAlchemy 모델이 entities/ 하위 8개 도메인 패키지로 분리되고, 각 엔티티에 repository 함수가 존재하며, 기존 테이블명/컬럼명이 100% 유지된다
**Depends on**: Phase 1
**Requirements**: ENTI-01, ENTI-02, ENTI-03, ENTI-04, ENTI-05, ENTI-06, ENTI-07, ENTI-08
**Success Criteria** (what must be TRUE):
  1. `from entities.article import Article, Comment`가 동작하고, 테이블명 `articles`/`comments`가 유지된다
  2. 14개 모델 전체가 SQLAlchemy 2.0 `Mapped[T]` 스타일로 작성되고, 기존 DB 스키마와 호환된다
  3. 각 entity 패키지의 `api/` 디렉토리에 CRUD repository 함수가 존재한다
  4. `pytest tests/entities/` 를 실행하면 모든 엔티티 테스트가 통과한다
**Plans**: TBD

### Phase 3: Core Analysis Features
**Goal**: 감성분석(KoELECTRA/Ollama)과 키워드 추출(KeyBERT)이 features/ 레이어에서 독립적으로 동작하고, 공개 API(`analyze()`, `analyze_batch()`)가 수집기 기능이 호출할 수 있는 형태로 존재한다
**Depends on**: Phase 2
**Requirements**: ANAL-01, ANAL-02
**Success Criteria** (what must be TRUE):
  1. `from features.sentiment import SentimentAnalyzer; analyzer.analyze("텍스트")`가 동작하고 기존 모델 결과와 동일하다
  2. `from features.keywords import KeywordExtractor; extractor.extract("텍스트")`가 동작한다
  3. Celery worker 프로세스 시작 시 ML 모델이 한 번만 로드되고 (`worker_process_init` 시그널), 태스크마다 재로드되지 않는다
**Plans**: TBD

### Phase 4: Collector Features
**Goal**: 5개 데이터 소스(Naver, YouTube, Twitter, Instagram, DCInside) 수집기가 각각 features/ 레이어에 존재하고, 수집+저장 흐름이 독립적으로 동작한다
**Depends on**: Phase 3
**Requirements**: COLL-01, COLL-02, COLL-03, COLL-04, COLL-05
**Success Criteria** (what must be TRUE):
  1. `from features.news import collect_news; collect_news(keyword="테스트")`를 호출하면 기사와 댓글이 DB에 저장된다
  2. 5개 수집기가 각각 독립적으로 실행 가능하고, 하나가 실패해도 다른 수집기에 영향을 미치지 않는다
  3. async 크롤러가 `shared.browser`의 Playwright 팩토리를 통해 실행되고, 각 수집기 feature의 sync public API가 `asyncio.run()`으로 래핑한다
  4. Twitter/Instagram 수집기가 `shared.rate_limiter`의 구현체를 사용하고, 중복 rate limiter 코드가 없다
**Plans**: TBD

### Phase 5: Celery Task Split
**Goal**: 1,261줄의 tasks.py가 도메인별 6개 파일로 분리되고, Celery autodiscover가 모든 태스크를 감지하며, 기존 beat 스케줄이 동일하게 동작한다
**Depends on**: Phase 4
**Requirements**: COLL-06, COLL-07
**Success Criteria** (what must be TRUE):
  1. `celery inspect registered` 출력에 기존 tasks.py의 모든 태스크 이름이 동일하게 존재한다
  2. 각 feature의 `worker/tasks.py`가 30-50줄 이하로 유지되고, DB 저장 로직이 포함되지 않는다 (repository로 위임)
  3. Celery beat 스케줄이 동일하게 동작하고 대시보드의 "수집 시작" 버튼이 정상 작동한다
**Plans**: TBD

### Phase 6: Advanced Analysis Features
**Goal**: 토픽 모델링(BERTopic), 트렌드 감지(IssueAlert), 욕설 필터가 features/ 레이어에서 동작하고, 수집된 데이터에 대해 분석을 실행할 수 있다
**Depends on**: Phase 5
**Requirements**: ANAL-03, ANAL-04, ANAL-05
**Success Criteria** (what must be TRUE):
  1. `from features.topics import TopicModeler`를 import하고 수집된 기사로 토픽 모델링을 실행하면 BERTopic 결과가 반환된다
  2. 감성 점수 급변 감지 시 IssueAlert가 DB에 생성된다 (`features/trends/`)
  3. `from features.moderation import filter_profanity`가 동작하고 욕설 텍스트를 올바르게 필터링한다
**Plans**: TBD

### Phase 7: Dashboard Split
**Goal**: 4,389줄의 app.py가 st.navigation 기반 멀티페이지 구조로 분할되고, 9개 독립 페이지가 features/의 public API만을 통해 데이터에 접근하며, session_state 키 충돌이 없다
**Depends on**: Phase 6
**Requirements**: DASH-01, DASH-02, DASH-03, DASH-04, DASH-05, DASH-06, DASH-07, DASH-08, DASH-09
**Success Criteria** (what must be TRUE):
  1. `streamlit run app/main.py`로 대시보드가 시작되고, 9개 탭(뉴스/유튜브/트위터/인스타/커뮤니티/분석/리포트/검색/설정)으로 이동할 수 있다
  2. 각 탭이 독립 페이지 파일로 존재하고, app.py처럼 단일 파일에 모든 로직이 없다
  3. 페이지 간 이동 시 session_state 키 충돌이 없고, prefix 네이밍(`naver__`, `youtube__` 등)이 일관되게 적용된다
  4. 모든 페이지의 DB 접근이 feature public API를 통해 이루어지고, 페이지 파일에 직접 SQL 쿼리가 없다
**Plans**: TBD

### Phase 8: Reporting and Infrastructure
**Goal**: PDF 리포트 생성이 features/reporting/에서 동작하고, Docker Compose/CI/CD/테스트/Makefile이 FSD 구조에 맞게 업데이트되어 운영 배포가 정상 동작한다
**Depends on**: Phase 7
**Requirements**: REPO-01, INFR-01, INFR-02, INFR-03, INFR-04, INFR-05
**Success Criteria** (what must be TRUE):
  1. `from features.reporting import generate_pdf_report`가 동작하고 PDF 파일이 생성된다
  2. `docker compose up -d --build`로 운영 서버(192.168.0.5)에 배포가 성공한다
  3. `pytest`를 실행하면 FSD 구조에 맞게 재구성된 전체 테스트가 통과한다
  4. `requirements/base.txt`, `requirements/ml.txt`, `requirements/dev.txt`로 분리되어 환경별 설치가 가능하다
  5. main 브랜치 push 시 GitHub Actions self-hosted runner를 통해 자동 배포가 실행된다
**Plans**: TBD

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Shared Infrastructure | 0/TBD | Not started | - |
| 2. Entity Layer | 0/TBD | Not started | - |
| 3. Core Analysis Features | 0/TBD | Not started | - |
| 4. Collector Features | 0/TBD | Not started | - |
| 5. Celery Task Split | 0/TBD | Not started | - |
| 6. Advanced Analysis Features | 0/TBD | Not started | - |
| 7. Dashboard Split | 0/TBD | Not started | - |
| 8. Reporting and Infrastructure | 0/TBD | Not started | - |

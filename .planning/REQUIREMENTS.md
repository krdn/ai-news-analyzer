# Requirements: AI News Analyzer

**Defined:** 2026-03-21
**Core Value:** 5개 데이터 소스의 한국어 콘텐츠 감성을 분석하여 여론 동향을 한눈에 파악

## v1 Requirements

### Foundation (shared/)

- [ ] **FOUND-01**: 통합 DB 세션 팩토리가 `shared/db/session.py`에 존재하고, 모든 모듈이 이를 통해 DB에 접근한다
- [ ] **FOUND-02**: `SentimentMixin`이 `shared/db/mixins.py`에 정의되어, sentiment_score/sentiment_label/analysis_model 컬럼을 제공한다
- [ ] **FOUND-03**: `BaseRateLimiter`가 `shared/rate_limiter/`에 정의되어, Twitter/Instagram이 각각 설정만 달리하여 사용한다
- [ ] **FOUND-04**: FSD 의존성 규칙(app→features→entities→shared)이 강제되고, 역방향 import가 없다
- [ ] **FOUND-05**: `shared/config/`에 환경변수, 캐시 TTL, 상수가 중앙 관리된다
- [ ] **FOUND-06**: `shared/celery/`에 Celery app 설정과 TaskProgress 프로토콜이 정의된다
- [ ] **FOUND-07**: `shared/browser/`에 Playwright 브라우저 팩토리가 정의되고, async/sync 래퍼를 제공한다
- [ ] **FOUND-08**: `pyproject.toml`에 editable install이 구성되어 `sys.path` 핵 없이 import 가능하다

### Entities (entities/)

- [ ] **ENTI-01**: Article/Comment 모델이 `entities/article/`에 존재하고 SentimentMixin을 사용한다
- [ ] **ENTI-02**: YoutubeVideo/YoutubeComment 모델이 `entities/youtube/`에 존재한다
- [ ] **ENTI-03**: Tweet/TwitterAccount 모델이 `entities/twitter/`에 존재한다
- [ ] **ENTI-04**: InstagramAccount/InstagramPost/InstagramComment 모델이 `entities/instagram/`에 존재한다
- [ ] **ENTI-05**: CommunityPost 모델이 `entities/community/`에 존재한다
- [ ] **ENTI-06**: IssueAlert, Press, SearchHistory, UserPreferences가 `entities/system/`에 존재한다
- [ ] **ENTI-07**: 모든 엔티티가 `__init__.py`로 public API를 노출하고, 기존 테이블명/컬럼명을 100% 유지한다
- [ ] **ENTI-08**: 각 엔티티에 repository 함수(CRUD)가 `api/` 디렉토리에 존재한다

### Collection Features (features/)

- [ ] **COLL-01**: Naver 뉴스 수집기가 `features/news/`에서 동작하고, 기사+댓글을 수집한다
- [ ] **COLL-02**: YouTube 수집기가 `features/youtube/`에서 동작하고, 영상+댓글을 수집한다
- [ ] **COLL-03**: Twitter 수집기가 `features/twitter/`에서 동작하고, GraphQL 기반 트윗을 수집한다
- [ ] **COLL-04**: Instagram 수집기가 `features/instagram/`에서 동작하고, 해시태그 검색+댓글을 수집한다
- [ ] **COLL-05**: DCInside 수집기가 `features/community/`에서 동작하고, 게시물을 수집한다
- [ ] **COLL-06**: 각 수집기의 Celery 태스크가 해당 feature의 `worker/tasks.py`에 독립적으로 존재한다
- [ ] **COLL-07**: Celery autodiscover가 모든 feature 태스크를 자동 감지한다

### Analysis Features (features/)

- [ ] **ANAL-01**: 감성분석기(KoELECTRA/Ollama)가 `features/sentiment/`에서 동작하고, 단일/배치 분석을 제공한다
- [ ] **ANAL-02**: 키워드 추출기(KeyBERT)가 `features/keywords/`에서 동작한다
- [ ] **ANAL-03**: 토픽 모델링(BERTopic)이 `features/topics/`에서 동작한다
- [ ] **ANAL-04**: 트렌드 감지(IssueAlert)가 `features/trends/`에서 동작한다
- [ ] **ANAL-05**: 욕설 필터(profanity)가 `features/moderation/`에서 동작한다

### Dashboard (app/)

- [ ] **DASH-01**: Streamlit 메인 앱이 `app/main.py`에서 `st.navigation`으로 페이지를 라우팅한다
- [ ] **DASH-02**: 뉴스 탭이 독립 페이지로 동작하고, 기사 목록/감성차트/워드클라우드를 표시한다
- [ ] **DASH-03**: YouTube 탭이 독립 페이지로 동작한다
- [ ] **DASH-04**: Twitter 탭이 독립 페이지로 동작한다
- [ ] **DASH-05**: Instagram 탭이 독립 페이지로 동작한다
- [ ] **DASH-06**: 커뮤니티 탭이 독립 페이지로 동작한다
- [ ] **DASH-07**: 설정 페이지(언론사 관리, 폰트 크기, 알림)가 독립 페이지로 동작한다
- [ ] **DASH-08**: 검색 히스토리 서비스가 FSD 구조 내에서 동작한다
- [ ] **DASH-09**: `st.session_state` 키가 페이지별 prefix로 충돌 없이 관리된다

### Reporting

- [ ] **REPO-01**: PDF 증거 리포트 생성기가 `features/reporting/`에서 동작한다

### Infrastructure

- [ ] **INFR-01**: Docker Compose(dev/prod)가 FSD 구조에 맞게 업데이트되고, 운영 배포가 정상 동작한다
- [ ] **INFR-02**: 기존 테스트가 FSD 구조에 맞게 재구성되고, `pytest` 전체 통과한다
- [ ] **INFR-03**: GitHub Actions CI/CD가 self-hosted runner 방식으로 main 브랜치 push 시 자동 배포한다
- [ ] **INFR-04**: requirements.txt가 base/ml/dev로 분리되어 환경별 설치가 가능하다
- [ ] **INFR-05**: Makefile이 FSD 구조에 맞게 업데이트된다

## v2 Requirements

### DB 정규화

- **NORM-01**: 감성분석 결과를 별도 `SentimentResult` 테이블로 분리
- **NORM-02**: SQLAlchemy 2.0 `Mapped[T]` 스타일로 전면 전환

### 패키지 관리

- **PKG-01**: pip → uv 또는 poetry 전환
- **PKG-02**: Python 3.12 공식 지원 + Docker 이미지 업그레이드

### 확장

- **EXT-01**: FastAPI REST API 레이어 추가
- **EXT-02**: 새로운 데이터 소스 플러그인 시스템

## Out of Scope

| Feature | Reason |
|---------|--------|
| 프론트엔드 프레임워크 변경 (React/Next.js) | Streamlit 유지, 리팩토링에 집중 |
| ML 모델 교체/재학습 | 기존 KoELECTRA/KcBERT 동작 보존 |
| DB 스키마 변경 (테이블명/컬럼명) | 운영 데이터 보존, 마이그레이션 리스크 |
| 실시간 스트리밍 분석 | v1 범위 초과 |
| 사용자 인증/권한 관리 | 현재 불필요 |

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| FOUND-01 | Phase 1 | Pending |
| FOUND-02 | Phase 1 | Pending |
| FOUND-03 | Phase 1 | Pending |
| FOUND-04 | Phase 1 | Pending |
| FOUND-05 | Phase 1 | Pending |
| FOUND-06 | Phase 1 | Pending |
| FOUND-07 | Phase 1 | Pending |
| FOUND-08 | Phase 1 | Pending |
| ENTI-01 | Phase 2 | Pending |
| ENTI-02 | Phase 2 | Pending |
| ENTI-03 | Phase 2 | Pending |
| ENTI-04 | Phase 2 | Pending |
| ENTI-05 | Phase 2 | Pending |
| ENTI-06 | Phase 2 | Pending |
| ENTI-07 | Phase 2 | Pending |
| ENTI-08 | Phase 2 | Pending |
| ANAL-01 | Phase 3 | Pending |
| ANAL-02 | Phase 3 | Pending |
| COLL-01 | Phase 4 | Pending |
| COLL-02 | Phase 4 | Pending |
| COLL-03 | Phase 4 | Pending |
| COLL-04 | Phase 4 | Pending |
| COLL-05 | Phase 4 | Pending |
| COLL-06 | Phase 5 | Pending |
| COLL-07 | Phase 5 | Pending |
| ANAL-03 | Phase 6 | Pending |
| ANAL-04 | Phase 6 | Pending |
| ANAL-05 | Phase 6 | Pending |
| DASH-01 | Phase 7 | Pending |
| DASH-02 | Phase 7 | Pending |
| DASH-03 | Phase 7 | Pending |
| DASH-04 | Phase 7 | Pending |
| DASH-05 | Phase 7 | Pending |
| DASH-06 | Phase 7 | Pending |
| DASH-07 | Phase 7 | Pending |
| DASH-08 | Phase 7 | Pending |
| DASH-09 | Phase 7 | Pending |
| REPO-01 | Phase 8 | Pending |
| INFR-01 | Phase 8 | Pending |
| INFR-02 | Phase 8 | Pending |
| INFR-03 | Phase 8 | Pending |
| INFR-04 | Phase 8 | Pending |
| INFR-05 | Phase 8 | Pending |

**Coverage:**
- v1 requirements: 43 total
- Mapped to phases: 43
- Unmapped: 0 ✓

---
*Requirements defined: 2026-03-21*
*Last updated: 2026-03-21 — traceability updated after roadmap creation (corrected COLL-06/07 from dual-phase to Phase 5 only; ANAL-01/02 separated to Phase 3, ANAL-03/04/05 to Phase 6)*

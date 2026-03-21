# AI News Analyzer

## What This Is

한국 뉴스 및 소셜 미디어 감성 분석 플랫폼. 네이버 뉴스, YouTube, Twitter, Instagram, DCInside에서 기사와 댓글을 수집하고, ML 모델(KcBERT/KoELECTRA)로 감성을 분석하며, Streamlit 대시보드로 시각화한다. 기존 news-sentiment-analyzer2(21K줄)를 FSD(Feature-Sliced Design) 아키텍처로 완전 재구조화하는 프로젝트.

## Core Value

5개 데이터 소스(뉴스/유튜브/트위터/인스타/커뮤니티)에서 수집한 한국어 콘텐츠의 감성을 분석하여 여론 동향을 한눈에 파악할 수 있어야 한다.

## Requirements

### Validated

(None yet — ship to validate)

### Active

- [ ] 기존 14개 DB 테이블과 호환되는 엔티티 모델 구축
- [ ] 5개 데이터 소스 수집기 FSD features/로 이관
- [ ] 감성 분석 파이프라인(KoELECTRA + Ollama) FSD features/로 통합
- [ ] Streamlit 대시보드를 멀티페이지 구조로 분할 (기존 4,389줄 → 페이지별 분리)
- [ ] Celery 태스크를 도메인별로 분리 (기존 1,261줄 tasks.py 분할)
- [ ] 공통 유틸리티(DB 세션, Rate Limiter, 비동기 헬퍼) shared/ 레이어로 추출
- [ ] 키워드 추출(KeyBERT) 및 토픽 모델링(BERTopic) 이관
- [ ] PDF 리포트 생성 기능 이관
- [ ] 기존 테스트 스위트 이관 및 FSD 구조에 맞게 재구성
- [ ] Docker 배포 환경 구성 (docker-compose.yml, docker-compose.prod.yml)

### Out of Scope

- 프론트엔드 프레임워크 변경 (Streamlit → React/Next.js 등) — 현 단계에서는 Streamlit 유지
- 새로운 데이터 소스 추가 — 기존 5개 소스 이관에 집중
- DB 스키마 변경 — 기존 테이블 호환 유지 (정규화는 v2에서 고려)
- ML 모델 교체 — 기존 KoELECTRA/KcBERT 유지
- 새 기능 개발 — 리팩토링에 집중, 기능 동일 유지

## Context

- **소스 프로젝트**: `/home/gon/projects/n8n/news-sentiment-analyzer2/` (21,000줄, 29개 Phase 진행됨)
- **핵심 문제**: `dashboard/app.py` 4,389줄 (48개 함수, UI+로직+데이터 혼재), `worker/tasks.py` 1,261줄 (19개 함수, DB 저장 중복)
- **DB 모델**: 14개 테이블 — Article, Comment, YoutubeVideo, YoutubeComment, CommunityPost, Tweet, TwitterAccount, InstagramAccount, InstagramPost, InstagramComment, IssueAlert, Press, SearchHistory, UserPreferences
- **감성분석 컬럼 중복**: sentiment_score, sentiment_label, analysis_model이 8개 모델에 산재
- **Rate Limiter 중복**: Twitter(144줄)와 Instagram(128줄) 각각 별도 구현
- **Async/Sync 경계**: Celery(sync)에서 asyncio.run()으로 async 크롤러 호출
- **운영 환경**: 192.168.0.5 Docker 컨테이너, PostgreSQL 5433, Redis 6380

## Constraints

- **기술 스택**: Python 3.9+, Streamlit, SQLAlchemy, Celery, Playwright, HuggingFace — 변경 불가
- **DB 호환성**: 기존 PostgreSQL 테이블명/컬럼명 100% 유지 (운영 데이터 보존)
- **패키지 매니저**: pip + requirements.txt (기존 유지, 추후 poetry/uv 전환 고려)
- **배포**: Docker Compose 기반 자체 호스팅 (192.168.0.5)
- **FSD 레이어 규칙**: app → features → entities → shared (상위→하위만 참조)

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| FSD 아키텍처 채택 (Python 변형) | 5개 도메인 분리, 의존성 방향 강제, 유지보수성 향상 | — Pending |
| Streamlit 멀티페이지 구조 사용 | 기존 4,389줄 단일 파일 분할, Streamlit 네이티브 지원 | — Pending |
| DB 테이블명 유지 (모델만 재구조화) | 운영 데이터 보존, 마이그레이션 리스크 최소화 | — Pending |
| GSD 워크플로우로 단계적 이관 | 21K줄 규모 → 세션 간 연속성 필요, Phase별 검증 | — Pending |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd:transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd:complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-03-21 after initialization*

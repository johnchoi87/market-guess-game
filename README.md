# Market Guess

과거의 주가지수 차트만 보고 다음 구간의 방향을 Long/Short으로 예측하는 백테스팅 게임입니다.

닉네임, 점수 저장, 순위표와 Docker/Vercel/GCP Firestore 배포 계획은 [ROADMAP.md](ROADMAP.md)를 참고하세요.

## 실행

```bash
python3 server.py
```

이 컴퓨터에서는 `http://127.0.0.1:8000`, 같은 와이파이의 다른 기기에서는
`http://이-컴퓨터의-로컬-IP:8000`을 열어 플레이합니다.

Yahoo Finance에서 S&P 500(`^GSPC`), KOSPI(`^KS11`) 일봉 데이터를 가져와 로컬에 캐시합니다. 네트워크가 없거나 요청이 실패하면 데모 데이터로 게임을 계속할 수 있습니다.

## 점수 저장소

기본값은 개발용 SQLite입니다. Firestore를 사용하려면 의존성을 설치하고 환경변수를 설정합니다.

```bash
python3 -m pip install -r requirements.txt
export SCORE_BACKEND=firestore
export GOOGLE_CLOUD_PROJECT=your-gcp-project-id
python3 server.py
```

로컬 Firestore 인증에는 Application Default Credentials를 사용할 수 있습니다. Vercel 운영 환경에서는 요청의 OIDC 토큰을 GCP Workload Identity Federation의 단기 자격 증명으로 교환합니다. 장기 서비스 계정 키는 필요하지 않습니다. 설정값 예시는 `.env.example`에 있습니다.

## Vercel Docker 배포

Vercel은 프로젝트 루트의 `Dockerfile.vercel`을 자동 감지합니다. 로컬에서는 다음처럼 동일 이미지를 검증할 수 있습니다.

```bash
docker build -f Dockerfile.vercel -t market-guess .
docker run --rm -p 8000:80 market-guess
```

상태 확인 엔드포인트는 `/healthz`입니다. 운영 환경에서는 `SCORE_BACKEND=firestore`와 GCP 인증 설정이 필요합니다.

## MVP 규칙

- 지수와 과거 기준일은 변동폭·추세·거래량 변화가 충분한 후보군에서 무작위로 선택됩니다.
- 미래 방향은 선별에 사용하지 않으며, 결과 구간의 절대 움직임만으로 지나치게 평평한 라운드를 제외합니다.
- 직전 60거래일의 캔들 차트를 보고 Long 또는 Short을 선택합니다.
- 다음 5거래일 후의 종가로 수익률과 정답을 판정합니다.
- 결과 확인 전에는 지수명과 날짜를 숨겨 시간대 단서를 줄입니다.
- 매매 비용은 MVP에서 0으로 간주합니다.
- 한 게임은 10라운드이며 자금이 300만원 이하가 되면 조기 종료됩니다.
- 게임 종료 시 자산, 수익률, 적중률, 최고 연승, 포인트와 등급을 보여줍니다.

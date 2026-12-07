# GrandDelivery (Three.js)

인도 소도시 거리를 배달원으로 누비는 오픈월드 게임. 오리지널 IP, 가상 브랜드만 사용.

```
npm install
npm run dev          # http://localhost:5188
npm run build        # dist/ (~30 MB)
npm run assets:build # assets_src → KTX2 텍스처 + meshopt GLB
npm run chars:build  # 사람(MPFB2)·소 다시 생성 → public/chars (Blender 5.1 필요)
npm run chars:compress # assets_src/chars → public/chars 압축만
```

조작: 드래그 시점 · WASD/QE 이동 · 1–4 카메라 · C 캐릭터 플레이 · H 튜닝 · P 기차 정지 · U HUD 숨김
게임: F 차량 타기/훔치기 · G 경적 · Space 점프 · M 전체 지도(클릭: 웨이포인트) · E 차이 사기·소 쓰다듬기·나룻배·손펌프 · X 미션 포기 · R 재도전 · Esc 일시정지·설정(키 재지정) · 게임패드·터치 지원 (METHODS §23–25). 탑승자가 있는 차를 빼앗으면 ★ 수배와 교통경찰 추격이 붙습니다. 진행은 localStorage에 자동 저장됩니다. 데스크톱에서 터치 UI 보기: `?touch`.
강: 거리 남쪽 끝 가트(계단)에서 쓰레기가 떠 있는 강에 들어가 헤엄칠 수 있습니다(평영, 물살에 떠밀림). 오래 있으면 오염 게이지가 올라 체력이 줄고, 손펌프(E)로 씻어냅니다. 나룻배(₹30)로 건너거나 사이드 잡 "강 건너 약 배달"을 할 수 있습니다 (METHODS §28).

구현 방법과 파이프라인: [docs/METHODS.md](docs/METHODS.md)

## Deploy (Vercel)

Static Vite build — no server code. Import the GitHub repo in Vercel and set **Root Directory** to the repo root (this folder). `vercel.json` already sets `npm ci` → `npm run build` → `dist/`, plus cache headers for the hashed bundle and the asset folders (`chars`, `models`, `vehicles`, `tex`, `hdri`, `basis`). Node ≥ 20.19 (Vite 8).

Check locally before pushing: `npm run build && npm run preview`.

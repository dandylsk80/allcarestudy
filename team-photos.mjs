/* 나의 회사 팀 사진(실사). 정사각형 320px JPEG를 base64 로 넣는다(이 워커에는 정적 파일 바인딩이 없어서 인라인).
   키: main·planner·design·analyst·marketing·scout·qa. 비어 있는 팀은 화면에서 SVG 그림(tmSvg)으로 대신한다.
   만드는 법: 원본을 받아 sharp 로 얼굴·손이 보이게 잘라 320px JPEG(장당 20KB 안팎) → base64. 출처는 아래 주석에 적는다. */
export const TEAM_PHOTOS = {};

# 콘티북

악보 PDF를 각자 올려 한곳에 모으고, 달력에서 날짜별 콘티를 짜서 순서대로 넘겨 보는 웹 앱입니다.
소스노트처럼 GitHub Pages(화면)와 Supabase(저장)로 무료로 돌아갑니다. 이 저장소에는 코드만 있고, 악보와 콘티는 팀 코드로 로그인해야 볼 수 있는 Supabase에만 있습니다.

## 할 수 있는 일

- **부서**: 로그인한 뒤 부서를 고르면 그 부서의 달력·악보·고정곡만 보입니다. 부서는 `depts.js`에서 추가합니다. 보기 좋게 나누는 기능이고, 팀 코드를 아는 사람은 모든 부서를 볼 수 있습니다.
- **악보**: PDF와 이미지(JPG·PNG 등)를 여러 개 한 번에 올리기, 사진 여러 장을 한 곡으로 묶기, 키·분위기(신남·조용)·고정곡 정하기, 제목·아티스트·키로 찾기.
- **달력과 콘티**: 하루에 콘티 여러 개, 누른 순서대로 곡 담기, 끌어서 순서 바꾸기, 그날만 다른 키와 송폼 적기. 송폼은 악보를 볼 때 위쪽에 보입니다.
- **고정곡**: 고정곡으로 정한 악보는 그 부서의 지난 콘티를 포함한 모든 콘티 맨 뒤에 자동으로 붙습니다.
- **악보 보기**: 콘티의 모든 곡을 이어서 넘기기. 화면 오른쪽·왼쪽 누르기, 밀기, 방향키, 블루투스 페달. 가로 화면에서는 두 쪽씩.
- **스티커와 그리기**: 악보를 열어 동그란 스티커와 글씨를 붙이거나 검은 펜·노란 형광펜으로 그리면 그 곡이 나오는 모든 콘티에 보입니다. 콘티 편집의 "그리기"는 그 콘티에만 보입니다. 원본 파일은 바뀌지 않습니다.
- **윙크넘기기**: 악보를 볼 때 단추를 켜면 카메라로 얼굴을 보고, 오른쪽 눈 윙크는 다음, 왼쪽 눈 윙크는 이전으로 넘깁니다. 영상은 기기 안에서만 처리하고 저장하거나 보내지 않습니다. 악보를 닫으면 카메라도 꺼집니다.
- **오프라인**: 한 번 연 악보는 인터넷이 끊겨도 볼 수 있습니다.

## 처음 설정하기

1. [Supabase](https://supabase.com/dashboard)에서 새 프로젝트를 만듭니다(소스노트와 별도). 지역은 Seoul.
2. SQL Editor → New query에 `supabase.sql` 전체를 붙여 넣고 Run.
3. Authentication → Users → Add user → Create new user. 이메일은 `team@contibook.invalid`, 비밀번호는 **팀 코드**, Auto Confirm User는 켭니다.
4. Project Settings의 프로젝트 주소와 publishable 키를 `config.js`에 넣습니다. secret 키는 넣지 않습니다.
5. GitHub 저장소 Settings → Pages → Deploy from a branch → `main` / `(root)`.

팀 로그인 주소가 공개돼 있으니 팀 코드는 12자 이상으로 길게 정하세요. 코드를 아는 사람은 모두 같은 권한(올리기·고치기·지우기)을 가집니다.

## 무료 한도

2026년 12월 [Supabase 무료 요금제](https://supabase.com/pricing) 기준: 파일 1GB, 한 달 전송량 5GB, 파일 하나 50MB. 일주일 동안 거의 쓰지 않으면 프로젝트가 멈추는데, 데이터는 남아 있고 대시보드에서 다시 켤 수 있습니다.

## 개발

빌드 없이 그대로 동작합니다. `npm install && npm test`는 `supabase.sql`의 권한 규칙을 실제 Postgres(PGlite)로 확인합니다.

- `app.js` 화면, `viewer.js` 악보 넘겨 보기, `store.js` 저장, `sw.js` 오프라인
- `marks.js` 스티커와 그림의 모양·합치기, `editor.js` 그리는 도구
- `wink.js` 윙크 판정, `vendor/face` 얼굴 인식 도구(MediaPipe Tasks Vision 0.10.21, Apache-2.0)
- `image.js` 이미지를 화질 손실 없이 PDF로 묶기(저장은 모두 PDF)
- `vendor/` [pdf.js](https://mozilla.github.io/pdf.js/) 4.10.38 (Apache-2.0)과 한글 PDF용 문자표·글꼴, [supabase-js](https://github.com/supabase/supabase-js) 2.120.0 (MIT)

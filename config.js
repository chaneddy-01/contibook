// Supabase 프로젝트 주소와 publishable(anon) 키. 이 키는 공개돼도 된다.
// 누가 악보와 콘티를 볼 수 있는지는 supabase.sql의 규칙이 정한다. secret 키는 절대 넣지 않는다.
export const CLOUD = { url: 'https://akvhgvsqoxeqoultgsbz.supabase.co', key: 'sb_publishable_DKLii2YyYbJBd2TltBlYFQ_1k7YZ_ME' };
// 팀 전체가 함께 쓰는 로그인. supabase.sql과 같아야 한다. 비밀번호가 팀 코드다.
export const TEAM_EMAIL = 'team@contibook.invalid';
// 앱 버전. v1.0은 저장소의 v1.0 가지에 그대로 있다.
export const VERSION = 'v1.2 베타';
// 콘티에서 키를 바꿔 보는 기능(beta 폴더). false로 바꾸면 v1.0처럼 키를 글자로만 적는다. 저장된 자료는 그대로 남는다.
export const BETA_KEYS = true;

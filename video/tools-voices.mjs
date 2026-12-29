// 동작마다 영상에 쓰는 음성 파일 목록(tools-pitch.py 입력)
import scenes, { PRONOUNCE } from './scenes.mjs';
import { voiceFile } from './lib/tts.mjs';
for (const s of scenes) s.steps.forEach((st, i) => st.say && console.log(`${s.id}#${i}\t${voiceFile(st.say, PRONOUNCE)}\t${st.say.slice(0, 24)}`));

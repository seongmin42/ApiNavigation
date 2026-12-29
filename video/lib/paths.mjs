import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VIDEO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = path.resolve(VIDEO, '..');
/** 산출물(음성·녹화·자막 그림·조각·완성본). .run/ 은 git 에 올라가지 않는다 */
export const OUT = path.join(ROOT, '.run', 'video');
export const APP = 'http://localhost:5182/';
export const API = 'http://localhost:8080/api/v1';
export const FPS = 30;
/** 화면 1600×900 을 2배(3200×1800)로 그려 캡처하고 2560×1440 으로 줄여 담는다 — 글자가 선명하다(1.2배 1080p 는 흐릿했음) */
export const VIEW = { width: 1600, height: 900, scale: 2 };
/** 완성본 크기. 자막·카드 그림은 1920×1080 기준으로 짜고 이 크기로 그린다 */
export const OUTW = 2560, OUTH = 1440;

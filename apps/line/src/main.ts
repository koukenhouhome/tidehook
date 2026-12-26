import './style.css';
import type { readBuild } from '../config.ts';

declare const __LINE_BUILD__: ReturnType<typeof readBuild>;
const { build, target } = __LINE_BUILD__;
document.querySelector('#status')!.textContent = 'プレビューの準備ができました';
document.querySelector('#build')!.textContent = target + ' / ' + build;

import { expect, it } from 'vitest';
import { languages } from '../../settings-preview/src/preferences.ts';
import { messages, noticeText } from '../src/messages.ts';

it('explains every lobby problem in each language', () => {
  for (const language of languages) {
    expect(Object.values(messages[language].notices).every(Boolean)).toBe(true);
    expect(noticeText(language, 'INVALID_MESSAGE')).toBe(messages[language].notices.other);
    expect(noticeText(language, 'ROOM_FULL')).toBe(messages[language].notices.ROOM_FULL);
  }
});

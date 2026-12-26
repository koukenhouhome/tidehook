const targets = ['development', 'review', 'production'];
export function readBuild(env: NodeJS.ProcessEnv) {
  const target = env.TIDEHOOK_TARGET;
  if (!target || !targets.includes(target))
    throw Error('Set TIDEHOOK_TARGET to development, review or production');
  const prefix = 'TIDEHOOK_' + target.toUpperCase() + '_';
  function requireSetting(key: string) {
    const value = env[prefix + key]?.trim();
    if (!value) throw Error('Missing ' + prefix + key);
    return value;
  }
  const build = requireSetting('BUILD');
  const liffId = requireSetting('LIFF_ID');
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(build)) throw Error('Invalid build ID');
  if (!/^[0-9]+-[a-zA-Z0-9_-]+$/.test(liffId)) throw Error('Invalid LIFF ID');
  return { target, build, liffId };
}

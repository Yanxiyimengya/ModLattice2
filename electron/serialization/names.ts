export function safeName(name: string) {
  return typeof name === 'string' && !!name.trim() && name.length <= 255
    && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name)
    && !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(name);
}

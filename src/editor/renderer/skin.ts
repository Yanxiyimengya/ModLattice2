// Original 64×64 "Copper" checker. Palette and pixel rows belong to the editor.
// UV origins (cap, jacket, sleeves and cuffs) follow the modern skin layout.
export const anatomy = [
  { name: 'head', pivot: [0, 0, 0], origin: [-4, -8, -4], extent: [8, 8, 8], base: [0, 0], overlay: [32, 0] },
  { name: 'body', pivot: [0, 0, 0], origin: [-4, 0, -2], extent: [8, 12, 4], base: [16, 16], overlay: [16, 32] },
  { name: 'rightArm', pivot: [-5, 2, 0], origin: [-3, -2, -2], extent: [4, 12, 4], base: [40, 16], overlay: [40, 32] },
  { name: 'leftArm', pivot: [5, 2, 0], origin: [-1, -2, -2], extent: [4, 12, 4], base: [32, 48], overlay: [48, 48] },
  { name: 'rightLeg', pivot: [-1.9, 12, 0], origin: [-2, 0, -2], extent: [4, 12, 4], base: [0, 16], overlay: [0, 32] },
  { name: 'leftLeg', pivot: [1.9, 12, 0], origin: [-2, 0, -2], extent: [4, 12, 4], base: [16, 48], overlay: [0, 48] },
] as const;
export type Limb = (typeof anatomy)[number]['name'];
const palette: Record<string, string> = {
  a: '#192337',
  b: '#283451',
  c: '#3a4b67',
  d: '#52647c',
  f: '#213235',
  g: '#125553',
  h: '#187672',
  i: '#2d9990',
  j: '#58c5ae',
  k: '#a4e6c6',
  l: '#382736',
  m: '#563444',
  n: '#754539',
  o: '#955838',
  p: '#c47b53',
  q: '#e2a471',
  r: '#f3ba83',
  s: '#ffd4a0',
  t: '#fff2d5',
  u: '#da542f',
  v: '#fa8439',
  w: '#ffb942',
  x: '#ffe190',
};
export function editorSkin(slim: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  function rect(x: number, y: number, w: number, h: number, c: string) {
    ctx.fillStyle = palette[c];
    ctx.fillRect(x, y, w, h);
  }
  function paint(x: number, y: number, rows: string[]) {
    rows.forEach((row, j) =>
      Array.from(row).forEach((c, i) => {
        if (palette[c]) rect(x + i, y + j, 1, 1, c);
      })
    );
  }
  for (const part of anatomy) {
    const [u, v] = part.base,
      [ou, ov] = part.overlay;
    const [width, height, depth] = part.extent;
    const arm = part.name.endsWith('Arm'),
      leg = part.name.endsWith('Leg');
    const w = arm && slim ? 3 : width,
      strip = 2 * (w + depth),
      top = v + depth;
    const face = u + depth;
    rect(u, v, strip, height + depth, leg ? 'b' : part.name === 'head' ? 'm' : 'h');
    if (part.name === 'head') {
      paint(8, 8, ['mnnnnmmn', 'nnoonnmm', 'nqqqrrqm', 'pnnrrnnq', 'qtarratq', 'rrqppqrr', 'pqrnnrqp', 'opqrrqpo']);
      for (const x of [0, 16])
        paint(x, 9, ['nnnnnmnm', 'nmmmnnmn', 'nmnmnmmn', 'mnpqqnmn', 'mnprpnmm', 'mnqppmlm', 'lmnopmml']);
      paint(24, 8, ['mnmmnmnm', 'nnnomnmn', 'mmmnnnon', 'lmmnnnmm', 'lmlmnnmn', 'mlmlmmmq', 'nmnmlmpq', 'pppppppq']);
      rect(16, 0, 8, 8, 'p');
      // Orange knit band and a headlamp, with uncovered hair beneath.
      rect(40, 0, 8, 8, 'v');
      rect(32, 8, 32, 1, 'v');
      rect(32, 9, 32, 1, 'u');
      paint(40, 8, ['vwvaaavv', 'uubaxtau', '..bwwwa.', 'n..aaa.n']);
      paint(32, 8, ['uvvwvvvv', 'uaaaaaaa', '..uaaa.u']);
      paint(48, 8, ['vvvwwuvv', 'aaaaaaau', 'u..aaa..']);
    } else if (arm) {
      rect(u, top, strip, 1, 'i');
      rect(u, top + 4, strip, 1, 'g');
      rect(u, top + 5, strip, 7, 'q');
      rect(u, top + 9, strip, 3, 'n');
      rect(u, top + 11, strip, 1, 'l');
      rect(ou, ov + 8, strip, 1, 'j');
      rect(ou, ov + 12, strip, 1, 'o');
      rect(ou + depth, ov + 12, w, 1, 'p');
      paint(face, top + 1, ['ihi', 'hgi', 'hhg', 'ghg', '.hg', 'rqr', 'qrp', 'rrq']);
      if (part.name === 'rightArm') paint(ou, ov + 5, ['.ww.', 'wxxw', '.vw.']);
      else paint(ou + depth, ov + 11, ['aba', 'axa', 'aca']);
    } else if (leg) {
      rect(u, top + 8, strip, 3, 'n');
      rect(u, top + 11, strip, 1, 'l');
      paint(face, top, ['bcbc', 'bccb', 'cccb', 'cbbc', 'bcdc', 'bcdb', 'bbbc', 'abbc', 'onno', 'npon', 'onno', 'llll']);
      rect(ou, ov + 11, strip, 1, 'm');
      paint(ou + depth, ov + 12, ['owwo', '...n', 'p..p']);
      if (part.name === 'rightLeg') paint(ou, ov + 5, ['nonn', 'owwo', 'oppo', 'nnnn']);
    } else {
      paint(20, 20, [
        'ggpqqphh',
        'ihgooghj',
        'jigggihi',
        'ihigghih',
        'ihhgghih',
        'hihghhhh',
        'gihhghhg',
        'ghghhgig',
        'ghhghhhg',
        'gghghhgg',
        'fffffffg',
        'bbccbbcc',
      ]);
      paint(32, 20, [
        'higgggih',
        'hhiggiih',
        'ihhiihhi',
        'ihhhhhhi',
        'hihhhhih',
        'hhiihihg',
        'ghihhhig',
        'hhiggiih',
        'ghghhhhg',
        'gghhhggg',
        'gggggggg',
        'bbbbbbbb',
      ]);
      rect(ou, ov + 13, strip, 2, 'n');
      paint(20, 36, [
        '.n....n.',
        '.o....o.',
        '.p....p.',
        '.o....o.',
        '.o..jko.',
        '.n..jjo.',
        '.o....o.',
        '.p....p.',
        '.o....o.',
        'noowwoon',
        'nonxxnon',
        'o......o',
      ]);
      paint(32, 36, [
        '.o....o.',
        '.o....o.',
        '.nooopp.',
        '.nvvwwn.',
        '.ovuvvn.',
        '.onnnno.',
        '.opvupo.',
        '.oppppo.',
        '.onnnno.',
      ]);
    }
  }
  return canvas;
}

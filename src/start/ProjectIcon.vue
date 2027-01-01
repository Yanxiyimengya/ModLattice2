<script setup lang="ts">
import { t } from '../../electron/i18n';
import type { ProjectKind } from './projects';

defineProps<{ kind: ProjectKind; image?: string }>();
</script>

<template>
  <img v-if="image" class="project-icon" :src="image" :alt="t('project.icon')" draggable="false"/>
  <svg v-else class="project-icon" viewBox="0 0 48 48" role="img" :aria-label="t(`icons.${kind}`)">
    <g v-if="kind === 'island'">
      <path fill="#af7748" d="M4 15 24 25V46L4 36Z"/>
      <path fill="#714837" d="M24 25 44 15V36L24 46Z"/>
      <path fill="#d99d61" d="m4 29 5 2.5v5L4 34zm10 0 5 2.5v5L14 34z"/>
      <path fill="#915a38" d="m9 31.5 5 2.5v5l-5-2.5zM19 36l5 2.5v5L19 41zm10-3 5-2.5v5L29 38zm10-1 5-2.5v5L39 37z"/>
      <path fill="#58af58" d="M4 14 24 24V35L19 32.5V28L14 25.5V30L9 27.5V24L4 21.5Z"/>
      <path fill="#347e50" d="M24 24 44 14V25L39 27.5V23L34 25.5V30L29 32.5V30L24 32.5Z"/>
      <path fill="#95dc69" d="M4 14 24 4 44 14 24 24Z"/>
      <path fill="#bbef81" d="m4 14 10-5 5 2.5-5 2.5 5 2.5-5 2.5zm20 5 5-2.5 5 2.5-5 2.5z"/>
      <path fill="#70be58" d="m19 14 10-5 5 2.5-10 5z"/>
    </g>
    <g v-else-if="kind === 'crystal'">
      <path fill="#6551b7" d="m4 32 20-8 19 8v5l-19 9-20-9z"/>
      <path fill="#413586" d="m24 40 19-8v5l-19 9z"/>
      <path fill="#9976eb" d="m4 32 20-9 19 9-19 9z"/>
      <path fill="#a886fa" d="M15 13 24 2 33 11 30 33 21 37Z"/>
      <path fill="#7451d3" d="M24 16 33 11 30 33 21 37Z"/>
      <path fill="#ebcbff" d="M15 13 24 2V16Z"/>
      <path fill="#cc9bff" d="M24 2 33 11 24 16Z"/>
      <path fill="#7546cd" d="m4 22 2-8 9 4 8 17-8 1z"/>
      <path fill="#c692ff" d="m4 22 7 2 9 12h-5z"/>
      <path fill="#e9c1ff" d="m4 22 2-8 5 10z"/>
      <path fill="#9966ec" d="m26 29 10-13 8-3-1 10-10 13-8 2z"/>
      <path fill="#6237bd" d="m32 30 11-7-10 13-8 2z"/>
      <path fill="#e4c4ff" d="m26 29 10-13 2 6z"/>
      <path fill="#c590ff" d="m36 16 8-3-6 9z"/>
    </g>
    <g v-else-if="kind === 'ore'">
      <path fill="#8995a7" d="M4 14 24 4l20 10v22L24 46 4 36Z"/>
      <path fill="#505c76" d="m24 24 20-10v22L24 46z"/>
      <path fill="#b7c2cd" d="M4 14 24 4l20 10-20 10Z"/>
      <path fill="#69778d" d="m5 27 6 3v5l-6-3zm10-6 7 3.5v5L15 26zm-3-8 7-3.5 6 3-7 3.5z"/>
      <path fill="#3a475e" d="m28 24 6-3v5l-6 3zm7 8 7-3.5v6L35 38z"/>
      <path fill="#2bc7cf" d="m5 18 7 3.5v7L5 25zm9 13 7 3.5V42l-7-3.5zm17-15 6-3 5 2.5-6 3z"/>
      <path fill="#80f6ef" d="m5 18 7 3.5v3L5 21zm9 13 7 3.5v3L14 34zm13 1 6-3v7l-6 3zm9-11 5-2.5V24l-5 2.5z"/>
      <path fill="#c2fff6" d="m11 12 7-3.5 6 3-7 3.5zm9 5 7-3.5 6 3-7 3.5z"/>
    </g>
    <g v-else-if="kind === 'bamboo'">
      <path fill="#418163" d="m3 32 21-10 21 10v5L24 47 3 37z"/>
      <path fill="#77b95e" d="m3 32 21-10 21 10-21 10z"/>
      <path fill="#b4df72" d="m4 32 10-5 6 3-10 5zm15 6 8-4 5 2-8 4z"/>
      <path fill="#338258" d="M10 31V11h6v23zm20 3V12h6v19z"/>
      <path fill="#85cc59" d="M10 11h3v21l-3-1.5zm20 1h3v20.5L30 34z"/>
      <path fill="#469c52" d="M19 35V5l4-2 4 2v30l-4 2z"/>
      <path fill="#a4dd5b" d="m19 5 4 2v30l-4-2z"/>
      <path fill="#d7ef82" d="m19 5 4-2 4 2-4 2zm-1 9 5 2 5-2v3l-5 2-5-2zm0 11 5 2 5-2v3l-5 2-5-2zm-9-5h7v3H9zm21 1h7v3h-7z"/>
      <path fill="#68ba56" d="M13 17 5 14 2 7l8 3zm12-4 6-8 9-1-6 7zm10 11 5-8 6-1-4 7z"/>
    </g>
    <g v-else-if="kind === 'sunflower'">
      <path fill="#548956" d="m6 34 18-9 18 9v4l-18 9-18-9z"/>
      <path fill="#91cf64" d="m6 34 18-9 18 9-18 9z"/>
      <path fill="#327655" d="M21 19h6v11l6-5h9l-6 8-9 2v4h-6z"/>
      <path fill="#62ad4e" d="M24 38 13 34l-7-9 10 1 5 5V20h3z"/>
      <path fill="#ef8a26" d="M19 4h10v4h7v7h4v9h-5v5h-7v3h-9v-4h-7v-6H8v-9h5V7h6z"/>
      <path fill="#ffcc36" d="M19 2h10v4h7v7h4v8h-6v5h-7v3h-8v-4h-7v-6H8v-7h5V6h6z"/>
      <path fill="#fff18a" d="M19 2h10v4H19zm-6 4h6v5h-6zm-5 6h5v5H8z"/>
      <path fill="#98512f" d="M17 12h3V9h8v3h3v8h-3v3h-8v-3h-3z"/>
      <path fill="#c17332" d="M17 12h3V9h8v4h-5v4h-6z"/>
    </g>
    <g v-else-if="kind === 'mountain'">
      <path fill="#8396ab" d="M2 27 24 16l22 11v8L24 46 2 35z"/>
      <path fill="#506783" d="m24 38 22-11v8L24 46z"/>
      <path fill="#deefff" d="M2 27 24 16l22 11-22 11L2 27z"/>
      <path fill="#b9dbf0" d="m2 27 22 11v4l-8-4v-3l-5-2.5v3L2 31z"/>
      <path fill="#8db8dc" d="m24 38 22-11v4L24 42z"/>
      <path fill="#6a86a9" d="M10 18 26 10l14 7v10l-16 8-14-7z"/>
      <path fill="#9eb4cb" d="m10 18 14 7v10l-14-7z"/>
      <path fill="#f3fcff" d="M10 18 26 10l14 7-16 8-14-7z"/>
      <path fill="#d5eeff" d="m10 18 14 7v6l-6-3v-3l-8-4z"/>
      <path fill="#8eb9dc" d="m24 25 16-8v4l-6 3v3l-5 2.5v-3L24 29z"/>
      <path fill="#84a7ca" d="M17 7 27 2l9 4.5v10l-10 5-9-4.5z"/>
      <path fill="#bed8eb" d="m17 7 9 4.5v10L17 17z"/>
      <path fill="#f9ffff" d="M17 7 27 2l9 4.5-10 5z"/>
      <path fill="#e3f7ff" d="m17 7 9 4.5v6L21 15v-3l-4-2z"/>
      <path fill="#aedff4" d="m26 11.5 10-5v4l-10 5z"/>
    </g>
    <g v-else-if="kind === 'chorus'">
      <path fill="#b79e6f" d="M3 31 24 21l21 10v6L24 47 3 37z"/>
      <path fill="#f0e9b1" d="M3 31 24 21l21 10-21 10z"/>
      <path fill="#d5c389" d="m3 31 21 10v6L3 37zm5 0 6-3 5 2-6 3zm21 2 5-3 6 3-6 3z"/>
      <path fill="#563965" d="M19 35V8h8v11h6v-6h7v13H27v9l-4 2zM7 27V16h7v5h9v8H11z"/>
      <path fill="#89538b" d="M19 35V8h4v29zM7 16h4v11l-4-2zm6 5h6v4h-6zm14-2h9v4h-9zm6-6h3v6h-3z"/>
      <path fill="#a976a4" d="M17 21h9v8h-9zM5 10h11v9H5zm26-3h11v10H31zM17 4h12v9H17z"/>
      <path fill="#76507b" d="M22 21h5v8h-5zm-6-11v9h-5v-9zm20-3h6v10h-6zM23 5h6v8h-6z"/>
      <path fill="#e5c4ce" d="M5 10l5-3 6 3-5 3zm26-3 5-3 6 3-6 3zM17 4l6-3 6 3-6 3z"/>
      <path fill="#efc1de" d="M7 13h3v4H7zm13-6h3v4h-3zm13 3h3v4h-3z"/>
    </g>
    <g v-else-if="kind === 'engine'">
      <path fill="#9c5032" d="m4 14 20-10 20 10v22L24 46 4 36z"/>
      <path fill="#603c35" d="m24 24 20-10v22L24 46z"/>
      <path fill="#ffb469" d="m4 14 20-10 20 10-20 10z"/>
      <path fill="#99472b" d="m11 14 13-6.5L37 14l-13 6.5z"/>
      <path fill="#584349" d="m13 15 11-5.5L35 15l-11 5.5z"/>
      <path stroke="#ee9053" stroke-width="2.5" d="m20 11 11 5.5M15 13.5 26 19"/>
      <path fill="#cd7541" d="m26 25 16-8v17l-16 8z"/>
      <path fill="#6e4439" d="m29 27 10-5v3l-10 5zm0 6 10-5v3l-10 5z"/>
      <g transform="matrix(.84 .42 0 1 14 30)">
        <path fill="#ffb262" d="M-3-10H3V-7L6-5 9-6 11-1 8 1 7 4 9 6 5 10 2 7H-2L-5 10-9 6-7 4-8 1-11-1-9-6-6-5-3-7Z"/>
        <circle r="5" fill="#663d33"/><circle r="2.5" fill="#ffd398"/>
      </g>
    </g>
    <g v-else-if="kind === 'furnace'">
      <path fill="#7d8a9e" d="M4 14 24 4l20 10v22L24 46 4 36z"/>
      <path fill="#536177" d="m24 24 20-10v22L24 46z"/>
      <path fill="#b9c6d2" d="M4 14 24 4l20 10-20 10Z"/>
      <path fill="#929fb3" d="m10 14 14-7 14 7-14 7z"/>
      <path fill="#606c82" d="m4 22 20 10v3L4 25zm8-4 4 2v9l-4-2zm-4 9 4 2v11l-4-2z"/>
      <path fill="#a8b4c2" d="m16 33 6 3v5l-6-3z"/>
      <path fill="#2c3041" d="m27 25 14-7v5l-14 7zm0 9 3-1.5V30l8-4v2.5l3-1.5v8l-14 7z"/>
      <path fill="#fb672f" d="m28 38 3-5 2 1 3-6 4 3v4l-12 6z"/>
      <path fill="#ffdb56" d="m31 40 2-5 2 1 2-4 1 5z"/>
    </g>
    <g v-else-if="kind === 'bookshelf'">
      <path fill="#a25d39" d="M4 12 28 2l16 8v26L20 46 4 38z"/>
      <path fill="#ec9e4b" d="m20 20 24-10v26L20 46z"/>
      <path fill="#ffcc79" d="M4 12 28 2l16 8-24 10Z"/>
      <path fill="#cd8040" d="m4 19 16 8v4L4 23zm0 11 16 8v4L4 34z"/>
      <path fill="#ffb65d" d="M9 14.5 33 4.5l3 1.5-24 10z"/>
      <g transform="matrix(1 -.4167 0 1 22 22)">
        <path fill="#673e38" d="M0 0h20v9H0zm0 12h20v9H0z"/>
        <path fill="#ef5b52" d="M1 1h4v8H1zm12 12h5v8h-5z"/>
        <path fill="#68c4b9" d="M6 3h4v6H6zm-4 9h5v9H2z"/>
        <path fill="#829af0" d="M11 1h4v8h-4zM8 14h4v7H8z"/>
        <path fill="#ffda73" d="M16 2h3v7h-3zM1 3h4v2H1zm1 11h5v2H2z"/>
      </g>
    </g>
    <g v-else-if="kind === 'lantern'">
      <path fill="#647083" d="M16 15V6l8-4 8 4v9h-4V8l-4-2-4 2v7z"/>
      <path fill="#394459" d="m7 19 17-8 17 8v19l-17 8-17-8z"/>
      <path fill="#687890" d="m7 19 17 8v19L7 38z"/>
      <path fill="#94a4b6" d="m7 19 17-9 17 9-17 8z"/>
      <path fill="#4b596c" d="M14 13 24 8l10 5v5l-10 5-10-5z"/>
      <path fill="#8493a8" d="M14 13 24 8l10 5-10 5z"/>
      <path fill="#ff9926" d="m10 23 12 6v12l-12-6zm16 6 12-6v12l-12 6z"/>
      <path fill="#ffdc54" d="m10 23 12 6v10l-12-6zm16 6 9-4.5v8L26 37z"/>
      <path fill="#fff8ae" d="m10 23 6 3v8l-6-3zm8 4 4 2v5l-4-2z"/>
    </g>
    <g v-else-if="kind === 'jukebox'">
      <path fill="#b56148" d="M4 15 24 5l20 10v21L24 46 4 36z"/>
      <path fill="#733f40" d="m24 25 20-10v21L24 46z"/>
      <path fill="#eb9760" d="M4 15 24 5l20 10-20 10z"/>
      <path fill="#6c3637" d="m7 20 14 7v14L7 34z"/>
      <path fill="#da7950" d="m27 27 14-7v14l-14 7z"/>
      <path fill="#995036" d="m7 25 14 7v4L7 29zm5-2.5 4 2v13l-4-2z"/>
      <path fill="#843c35" d="m27 32 14-7v4l-14 7zm5-7.5 4-2v13l-4 2z"/>
      <path fill="#68373a" d="m10 17 20-10 7 4-20 10z"/>
      <path fill="#383243" d="M14 17V9l4-5 9-3 6 2 2 7-19 10z"/>
      <path fill="#504967" d="M16 20v-8l4-6 9-3 4 1.5 2 6z"/>
      <path fill="#71c966" d="M22 17v-5l3-3 4-1 2 4z"/>
      <path fill="#c2ef77" d="M24 13l3-2v3l-3 1z"/>
    </g>
    <g v-else-if="kind === 'anvil'">
      <path fill="#455067" d="m7 33 18-8 16 8v5l-18 8-16-8z"/>
      <path fill="#74839b" d="m7 33 18-8 16 8-18 8z"/>
      <path fill="#333d55" d="m23 41 18-8v5l-18 8z"/>
      <path fill="#5d6b84" d="m13 20 12-6 12 6-4 10 4 2-13 6-12-6 4-2z"/>
      <path fill="#3b465e" d="m24 25 13-5-4 10 4 2-13 6z"/>
      <path fill="#828fa5" d="m2 14 15-4 14-7 15 7v8L22 30l-11-6-9-6z"/>
      <path fill="#515e75" d="m22 22 24-12v8L22 30zM2 18l10-1 4 2-5 5z"/>
      <path fill="#bfcad9" d="m2 14 11-5 4 1 14-7 15 7-24 12-10-5z"/>
      <path fill="#e1eaf4" d="m13 18 23-12 4 2-23 12z"/>
    </g>
    <g v-else-if="kind === 'tree'">
      <path fill="#53977b" d="m11 38 13-6 13 6v3l-13 6-13-6z"/>
      <path fill="#9ecb79" d="m11 38 13-6 13 6-13 6z"/>
      <path fill="#77423c" d="M20 21h8v17l-4 2-4-2z"/>
      <path fill="#b86b46" d="m20 23 4 2v15l-4-2z"/>
      <path fill="#b54b70" d="m3 17 20-10 22 11v9l-12 6-7-3-8 4-15-8z"/>
      <path fill="#ea718e" d="m3 17 15 8v9L3 26zm23 0 7 4v12l-7-3z"/>
      <path fill="#ff9eb3" d="m3 17 20-10 22 11-12 6-7-3-8 4z"/>
      <path fill="#f589a6" d="m12 9 13-6 13 6v11l-13 6-13-6z"/>
      <path fill="#d75e8a" d="m25 15 13-6v11l-13 6z"/>
      <path fill="#ffc4d0" d="m12 9 13-6 13 6-13 6z"/>
      <path fill="#ffdae3" d="m15 12 4 2v4l-4-2zm-9 9 4 2v4l-4-2z"/>
    </g>
    <g v-else-if="kind === 'ice'">
      <path fill="#69c6f4" d="m4 14 20-10 20 10v22L24 46 4 36z"/>
      <path fill="#327bc1" d="m24 24 20-10v22L24 46z"/>
      <path fill="#9ce5ff" d="m4 30 10-10 4 2-13 14-1-.5zm10 11 10-11v5l-7 7.5z"/>
      <path fill="#52a6e7" d="m24 30 8-13 6 1-14 17zm7 12.5 13-22v9l-7.5 10.25z"/>
      <path fill="#bceaff" d="m4 14 20 10v7l-5-2.5V34l-4-2v-6l-7-3.5V27l-4-2z"/>
      <path fill="#89c9f6" d="m24 24 20-10v6l-5 2.5V27l-4 2v-5l-6 3v5l-5 2.5z"/>
      <path fill="#e4f7ff" d="m4 14 20-10 20 10-20 10z"/>
      <path fill="#fff" d="m12 14 10-5 6 3-10 5zm12 3 8-4 4 2-8 4z"/>
    </g>
    <g v-else-if="kind === 'chest'">
      <path fill="#95552a" d="m3 15 25-12 17 9v22L20 46 3 37z"/>
      <path fill="#df8a36" d="m20 24 25-12v22L20 46z"/>
      <path fill="#ffc45e" d="M3 15 28 3 45 12 20 24Z"/>
      <path fill="none" stroke="#874527" stroke-width="3" d="m3 24 17 9 25-12"/>
      <path fill="#ffe08c" d="m6 13.5 3.5-1.7 17 9-3.5 1.7zm16-7.7 3.5-1.7 17 9-3.5 1.7z"/>
      <path fill="#ffbf54" d="m23 22.5 3.5-1.7v22L23 44.5zm16-7.7 3.5-1.7v22L39 36.8z"/>
      <path fill="#69412c" d="m29 25 7-3.5V31l-7 3.5z"/>
      <path fill="#fff0a1" d="m30 24 5-2.5V29l-5 2.5z"/>
    </g>
    <g v-else-if="kind === 'book'">
      <path fill="#3156a2" d="M3 17 26 4 45 14v16L22 44 3 33z"/>
      <path fill="#729af4" d="m22 40 23-14v4L22 44z"/>
      <path fill="#ffe5b0" d="M21 30 43 17v10L21 40Z"/>
      <path fill="#5c8ae4" d="M3 17 26 3 45 14 22 28Z"/>
      <path fill="#223c7b" d="m22 28 23-14v4L22 32z"/>
      <path fill="#92c1ff" d="M3 17 26 3l4 2L7 19zM3 21l4 2v9l-4-2z"/>
      <path fill="#d1f8ff" d="m17 18 7-4 2-5 2 4 7 1-8 3-3 5-1-4z"/>
      <path fill="#ef675e" d="m31 29 6-3.5V39l-3-2-3 5z"/>
    </g>
    <g v-else-if="kind === 'tower'">
      <path fill="#8491a7" d="m9 22 15-7 15 7v17l-15 7-15-7z"/>
      <path fill="#515d74" d="m24 29 15-7v17l-15 7z"/>
      <path fill="#333b55" d="m15 31 5 2.5V44l-5-2.5zm14 2 4-2v6l-4 2z"/>
      <path fill="#abb6c9" d="M5 13 24 4 43 13V25L24 34 5 25Z"/>
      <path fill="#738198" d="m24 22 19-9v12l-19 9z"/>
      <path fill="#d6dce6" d="M5 13 24 4 43 13 24 22Z"/>
      <path fill="#626d85" d="m12 13 12-5.5L36 13l-12 5.5z"/>
      <path fill="#ed735c" d="m11 16 6 3v11l-3-4-3 1z"/>
      <path fill="#49546b" d="m28 20 4-2v5l-4 2zm8-4 4-2v5l-4 2z"/>
    </g>
    <g v-else-if="kind === 'village'">
      <path fill="#598653" d="m2 33 21-10 23 11v3L25 47 2 36z"/>
      <path fill="#a7cf66" d="m2 33 21-10 23 11-21 10z"/>
      <path fill="#905933" d="M5 18 15 8l27 11v14l-17 9L5 32z"/>
      <path fill="#b6b6ad" d="m9 17 6-6 6 10v19L9 34z"/>
      <path fill="#797a7e" d="m27 26 12-6v14l-12 6z"/>
      <path fill="#74432b" d="m11 23 8 4v12l-8-4z"/>
      <path fill="#db9f59" d="m12 25 6 3v9l-6-3z"/>
      <path fill="#664635" d="m13 27 4 2v3l-4-2z"/>
      <path fill="#c4ebf3" d="m29 27 8-4v7l-8 4z"/>
      <path fill="#8d643c" d="M2 22v-6h5v-5h5V7l16-5 6 3v4l6 3v4l6 3v5l-20 9-5-3v-5l-5-2v-5l-5-2v5l-5-2v5z"/>
      <path fill="#c69255" d="M12 7 28 1l6 3-17 7zm5 9 17-7 6 3-18 8zm5 9 18-9 6 3-19 10z"/>
      <path fill="#f1c97a" d="M2 16h5v-5h5V7l5 3v6l5 3v6l5 3v5l-6-3v-5l-5-2v-5l-5-2v5l-5-2v5l-4-2z"/>
    </g>
    <g v-else-if="kind === 'campfire'">
      <path fill="#6c4232" d="M2 30 12 25l32 12v5l-9 5L2 36zM12 45 4 41v-6l31-12 8 4v6z"/>
      <path fill="#ab6030" d="m2 30 10-5 32 12-9 4zm2 5 31-12 8 4-31 12z"/>
      <path fill="#ea9c52" d="m4 35 8 4v6l-8-4zm31 6 9-4v5l-9 5z"/>
      <path fill="#7f4027" d="M2 26 10 22l33 10v5l-9 4L2 31z"/>
      <path fill="#bc7339" d="m2 26 8-4 33 10-9 4z"/>
      <path fill="#ffca73" d="m2 26 8 3v5l-8-3zm32 10 9-4v5l-9 4z"/>
      <path fill="#e85426" d="M11 29V16l6 6v-9h5V6l9 9v7l6-6v13l-8 7-11-2z"/>
      <path fill="#ff9b26" d="M14 30v-8l5 4V15l5-9 4 10v9l6-5v10l-8 5-8-2z"/>
      <path fill="#ffee6c" d="M19 32v-6l3 2 3-11 5 10-2 6-4 2z"/>
      <path fill="#d3d8da" d="M10 8h6v6h-6zm6-7h7v5h-7zm16 6h4v4h-4z"/>
    </g>
    <g v-else-if="kind === 'beacon'">
      <path fill="#87ceda" d="M4 14 24 4l20 10v22L24 46 4 36z"/>
      <path fill="#549aac" d="m24 24 20-10v22L24 46z"/>
      <path fill="#d2f6fb" d="M4 14 24 4l20 10-20 10z"/>
      <path fill="#343052" d="m6 31 18-9 18 9v4l-18 9-18-9z"/>
      <path fill="#554673" d="m6 31 18-9 18 9-18 9z"/>
      <path fill="#18afac" d="M10 17 24 10l14 7v13l-14 7-14-7z"/>
      <path fill="#5ae6d0" d="m10 17 14 7v13l-14-7z"/>
      <path fill="#9ffff0" d="m10 17 14-7 14 7-14 7z"/>
      <path fill="#d4fff6" d="m14 17 10-5 10 5-10 5z"/>
      <path fill="none" stroke="#bdf7ff" stroke-width="2" d="m5 14 19 9 19-9M24 23v22"/>
      <path fill="#f1ffff" d="m7 13 11-5 4 2-11 5zm-1 4 4 2v7l-4-2zm30 5 5-3v6l-5 3z"/>
    </g>
    <g v-else-if="kind === 'enchantingTable'">
      <path fill="#393350" d="M3 21 24 11l21 10v15L24 46 3 36z"/>
      <path fill="#211e3a" d="m24 31 21-10v15L24 46z"/>
      <path fill="#625182" d="m9 30 6 3v5l-6-3zm18 6 6-3v5l-6 3zm11-5 4-2v5l-4 2z"/>
      <path fill="#a02f49" d="M3 21 24 11l21 10v6L24 37 3 27z"/>
      <path fill="#e94748" d="M3 21 24 11l21 10-21 10z"/>
      <path fill="#3cc8c9" d="m3 21 6 3v7l-6-3zm36 3 6-3v7l-6 3zm-21 4 6 3 6-3v7l-6 3-6-3z"/>
      <path fill="#90f4e3" d="m3 21 6-3 6 3-6 3zm30 0 6-3 6 3-6 3zM18 28l6-3 6 3-6 3z"/>
      <path fill="#753725" d="M6 5 19 6l5 4 5-4 13-1-5 15-9 1-4 4-4-4-9-1z"/>
      <path fill="#ffb445" d="M7 4 19 5l5 4 5-4 12-1-5 14-8 1-4 4-4-4-9-1z"/>
      <path fill="#ffeab4" d="M9 2l10 1 5 5v12l-5-4-6-1z"/>
      <path fill="#fff5cf" d="m24 8 5-5 10-1-4 13-6 1-5 4z"/>
      <path fill="#ce985b" d="m14 6 6 2v2l-5-1zm14 4 6-3-1 3-5 2z"/>
    </g>
    <g v-else-if="kind === 'portal'">
      <path fill="#34314e" d="M6 12 34 2l8 4v30L14 46l-8-4z"/>
      <path fill="#59517c" d="m6 12 8 4v30l-8-4z"/>
      <path fill="#8274a1" d="M6 12 34 2l8 4-28 10z"/>
      <path fill="#423a64" d="m6 19 8 4v5l-8-4zm0 14 8 4v5l-8-4zM17 13l7-3 8 4-7 3z"/>
      <path fill="#ac3feb" d="m13 9 7-2 8 4-7 2zm6 10 18-6v20l-18 6z"/>
      <path fill="#6b27aa" d="m22 20 15-5v18l-15 5z"/>
      <path fill="#9149e9" d="m22 24 12-4v10l-8 3v-6l4-1v3l1-1v-4l-9 3zm10 8 5-2v3l-5 2z"/>
      <path fill="#d993ff" d="m19 19 6-2v3l-6 2zm12 2 4-2v4l-4 2zm-9 10 4-2v4l-4 2zM3 6h4v4H3zm39 9h4v4h-4zM9 28h3v3H9z"/>
    </g>
    <g v-else-if="kind === 'enderChest'">
      <path fill="#255058" d="M3 15 28 3l17 9v22L20 46 3 37z"/>
      <path fill="#143a43" d="m20 24 25-12v22L20 46z"/>
      <path fill="#437877" d="M3 15 28 3 45 12 20 24Z"/>
      <path fill="#1d444c" d="m10 15 18-8 10 5-18 8z"/>
      <path fill="#101f31" d="M3 23 20 32l25-12v4L20 36 3 27z"/>
      <path fill="#64a490" d="m3 15 4 2v7l-4-2zm0 15 4 2v7l-4-2zm13-8 4 2v8l-4-2zm0 14 4 2v8l-4-2z"/>
      <path fill="#366965" d="m20 24 4-2v8l-4 2zm0 14 4-2v8l-4 2zm21-24 4-2v8l-4 2zm0 14 4-2v8l-4 2z"/>
      <path fill="#c5a542" d="m28 24 9-4v11l-9 5z"/>
      <path fill="#ffe37a" d="m28 24 9-4v5l-9 5z"/>
      <path fill="#7eb755" d="m29 27 7-3v6l-7 3z"/>
      <path fill="#202939" d="m31 26 3-1v6l-3 1z"/>
      <path fill="#d892ff" d="M5 6h4v4H5zm32-4h4v4h-4zM9 26h4v4H9z"/>
    </g>
    <g v-else-if="kind === 'desert'">
      <path fill="#dd9659" d="m3 27 21-10 21 10v9L24 46 3 36Z"/>
      <path fill="#ad6749" d="m24 37 21-10v9L24 46Z"/>
      <path fill="#ffda86" d="m3 27 21-10 21 10-21 10Z"/>
      <path fill="#edb069" d="m10 27 8-4 5 2-8 4zm17 3 8-4 5 2-8 4z"/>
      <path fill="#4d975e" d="M18 29V8l6-3 6 3v8l4-2V9l5 2v7l-9 5v6l-6 3Z"/>
      <path fill="#81bf63" d="m18 8 6 3v21l-6-3v-5l-9-5v-8l5 2v4l4 2Z"/>
      <path fill="#b5df80" d="m18 8 6-3 6 3-6 3zm-9 3 4-2 5 2-4 2z"/>
    </g>
    <g v-else-if="kind === 'taiga'">
      <path fill="#6ba299" d="m5 33 19-9 19 9v5l-19 9-19-9Z"/>
      <path fill="#c1e6d7" d="m5 33 19-9 19 9-19 9Z"/>
      <path fill="#85543b" d="M20 27h8v10l-4 2-4-2z"/>
      <path fill="#216459" d="M24 2 35 15l-4 1 8 6-5 2 9 6-19 6L5 30l9-6-5-2 8-6-4-1z"/>
      <path fill="#3a9171" d="M24 2v34L5 30l9-6-5-2 8-6-4-1z"/>
      <path fill="#7dc996" d="M24 2v14l-11-1zm-7 14 7 3v6L9 22z"/>
    </g>
    <g v-else-if="kind === 'ocean'">
      <path fill="#38adbc" d="m3 24 21-10 21 10v12L24 46 3 36z"/>
      <path fill="#23708b" d="m24 34 21-10v12L24 46z"/>
      <path fill="#8be3dd" d="m3 24 21-10 21 10-21 10z"/>
      <path fill="#ed785c" d="M19 29V19h-8V8h5v6h4V5h6v15h6V10h5v14H26v5z"/>
      <path fill="#ffb690" d="M19 18h4v11h-4zm1-13h6v5h-6zm-9 3h5v4h-5zm21 2h5v5h-5z"/>
      <path fill="#dbeffe" d="M8 31h4v4H8zm21 4h4v4h-4zm9-6h4v4h-4z"/>
    </g>
    <g v-else-if="kind === 'mushroom'">
      <path fill="#845c83" d="m5 33 19-9 19 9v5l-19 9-19-9z"/>
      <path fill="#b481a6" d="m5 33 19-9 19 9-19 9z"/>
      <path fill="#ffedc9" d="M17 16h14v18l-7 3-7-3z"/>
      <path fill="#c8ac91" d="m24 24 7-4v14l-7 3z"/>
      <path fill="#c54746" d="M4 13 24 3l20 10v10l-20 9-20-9z"/>
      <path fill="#ec6258" d="m4 13 20-10 20 10-20 10z"/>
      <path fill="#fff1cd" d="m11 12 6-3 6 3-6 3zm13 4 7-4 6 3-7 4zM8 18l5 2v5l-5-2zm25 4 5-2v4l-5 2z"/>
    </g>
    <g v-else-if="kind === 'lava'">
      <path fill="#674046" d="m3 14 21-10 21 10v22L24 46 3 36z"/>
      <path fill="#412f3b" d="m24 24 21-10v22L24 46z"/>
      <path fill="#f47635" d="m3 14 21-10 21 10-9 4v12l-6 3V21l-6 3-6-3v14l-5-2V21L3 16z"/>
      <path fill="#ffcd63" d="m3 14 12-6 6 3-6 3 10 5 9-5-6-3 6-2 11 5-21 10z"/>
      <path fill="#7d4340" d="m12 10 6-3 6 3-6 3zm12 5 5-2 5 2-5 3z"/>
    </g>
    <g v-else-if="kind === 'pickaxe'">
      <path fill="#90502d" d="M5 39 33 11l6 6-28 28H5z"/>
      <path fill="#dda153" d="M5 39 33 11l3 3-28 28H5z"/>
      <path fill="#207b84" d="M7 7h17v4h6v4h5v5h5v6h3v16l-8-9v-5h-5v-5h-5v-5h-6v-4h-5z"/>
      <path fill="#46d2ca" d="M5 5h18v4h7v5h5v5h5v6h3v12l-5-7v-5h-5v-5h-5v-5h-6v-4h-9z"/>
      <path fill="#b2f6e0" d="M5 5h18v4H10zm26 10h4v4h-4z"/>
    </g>
    <g v-else-if="kind === 'sword'">
      <path fill="#6a4431" d="M3 39 18 24l6 6L9 45H3z"/>
      <path fill="#ce8e4b" d="M3 39 18 24l3 3L6 42H3z"/>
      <path fill="#156979" d="M13 24 35 3h10v10L24 35Z"/>
      <path fill="#1ebbbf" d="M16 23 36 5h7v7L23 32z"/>
      <path fill="#5be1d9" d="M16 23 36 5h7L20 28z"/>
      <path fill="#bcffef" d="m23 17 6-6v7l-6 6zm11-10 2-2h7l-6 6z"/>
      <path fill="#144c5d" d="M4 16h9v4h5v4h6v6h4v5h4v9h-6v-6h-5v-5h-6v-6h-5v-5H4zM2 38h8v8H2z"/>
      <path fill="#258e94" d="M4 16h9v4h5v4h6v6h4v5h4v6h-4v-5h-5v-5h-6v-6h-5v-5H4z"/>
      <path fill="#52d8ca" d="M4 16h8v4H4zm13 8h6v5h-6zM2 38h6v5H2z"/>
    </g>
    <g v-else-if="kind === 'shield'">
      <path fill="#596375" d="M6 6 36 2l6 3v29L24 46l-13-7-5-7z"/>
      <path fill="#97a4b3" d="M6 6 36 2l6 3-30 5v25l-6-3z"/>
      <path fill="#d7dfe2" d="M11 9 42 5v29L24 46l-13-8z"/>
      <path fill="#996036" d="m15 12 23-3v23L24 41l-9-5z"/>
      <path fill="#d89750" d="m15 12 6-.8v28.3l-6-3.5zm12-1.6 5-.6v27L27 40z"/>
      <path fill="#b37842" d="m22 11 4-.5V40l-2 1-2-1zm11-1.5 4-.5v23.5l-4 3z"/>
      <path fill="#5e483c" d="M17 15h3v3h-3zm16-2h3v3h-3zM17 31h3v3h-3zm16-2h3v3h-3z"/>
      <path fill="#f2f8fc" d="m6 6 30-4 6 3-31 4z"/>
    </g>
    <g v-else-if="kind === 'map'">
      <path fill="#af683e" d="M3 12 17 5l14 6 14-7v31l-14 8-14-6-14 7z"/>
      <path fill="#ffe6a5" d="M3 12 17 5l14 6 14-7v28l-14 8-14-6-14 7z"/>
      <path fill="#efb66b" d="m17 5 14 6v29l-14-6z"/>
      <path fill="#7ad4dd" d="m3 28 8-4 6 1 7 6 7 1 14-8v8l-14 8-14-6-5-3-9 5z"/>
      <path fill="#4dafbd" d="m17 25 7 6 7 1v8l-14-6z"/>
      <path fill="#8abd58" d="m3 12 10-5v7l-5 3v4l-5 3zm31-2 11-6v7l-6 3v4l-5 2z"/>
      <path fill="#986244" d="M7 26h4v4H7zm6-6h4v4h-4zm6-5h4v4h-4zm6 4h4v4h-4z"/>
      <path fill="none" stroke="#e44c3e" stroke-width="4" d="m29 19 10 8m0-12L29 31"/>
    </g>
    <g v-else-if="kind === 'potion'">
      <path fill="#a45534" d="M17 3h14v11H17z"/>
      <path fill="#f7ae61" d="M17 3h14v4H17zm0 4h6v5h-6z"/>
      <path fill="#879cd6" d="M14 10h20v6h-3v3l10 7v12l-8 8H15l-8-8V26l10-7v-3h-3z"/>
      <path fill="#d7f4ff" d="M14 10h20v4H14zm3 6h9v5l10 5v12l-6 5H15l-8-6V26l10-7z"/>
      <path fill="#bc263d" d="m11 28 8-4 11 3 7-1v10l-6 6H17l-6-6z"/>
      <path fill="#ff474d" d="m11 28 8-4 11 3 3 6-5 5H15l-4-4z"/>
      <path fill="#ff9586" d="m11 28 8-4 11 3 7-1-5 5-12-3-9 3zM24 33h4v4h-4z"/>
      <path fill="#fff" d="M16 25h5v5h-5zm-3 6h4v4h-4zm5-20h7v3h-7z"/>
      <path fill="#ff777a" d="M37 6h5v5h-5zm-1 9h4v4h-4zM6 15h5v5H6z"/>
    </g>
    <g v-else-if="kind === 'compass'">
      <path fill="#596477" d="m3 17 21-11 21 11v16L24 45 3 33z"/>
      <path fill="#35404c" d="m24 35 21-12v10L24 45z"/>
      <path fill="#c4ced9" d="M3 16 24 4l21 12v8L24 36 3 24z"/>
      <path fill="#263042" d="m8 18 16-9 16 9v4l-16 9-16-9z"/>
      <path fill="#f05551" d="m15 28 6-11 7 5z"/>
      <path fill="#e7eaf1" d="m33 12-5 10-7-5z"/>
      <circle cx="24" cy="20" r="2.3" fill="#ffcf7d"/>
    </g>
    <g v-else-if="kind === 'apple'">
      <path fill="#d88321" d="M7 18h5v-5h9v3h6v-3h9v5h5v17h-5v6h-8v3h-9v-3h-7v-6H7z"/>
      <path fill="#ffbf38" d="M7 18h5v-5h9v3h6v-3h9v17h-5v6H12v-5H7z"/>
      <path fill="#fff38a" d="M12 19h8v5h-4v5h-4z"/>
      <path fill="#9b6230" d="M22 18V9h-4V4h6v5h3v9z"/>
      <path fill="#81bd5e" d="M27 11V6h5V3h6v5h-4v3z"/>
    </g>
    <g v-else-if="kind === 'bee'">
      <path fill="#674c39" d="m7 18 20-10 16 8v17L23 43 7 35z"/>
      <path fill="#ec9f32" d="m23 26 5-3v17l-5 3zm10-5 5-3v17l-5 3z"/>
      <path fill="#ffcf4e" d="m7 18 20-10 16 8-20 10v17L7 35z"/>
      <path fill="#654438" d="M8 24h4v6H8zm10 5h4v6h-4zm12-7 5-2-16-8-5 2z"/>
      <path fill="#bbebf9" d="m26 15 4-10 9-2 3 6-10 7zm-2 3-12-9-9 3 2 6 13 4z"/>
    </g>
    <g v-else-if="kind === 'pig'">
      <path fill="#d26b7e" d="M4 14 24 4l20 10v22L24 46 4 36z"/>
      <path fill="#ffb7bd" d="M4 14 24 4l20 10-20 10Z"/>
      <path fill="#f1909b" d="m4 14 20 10v22L4 36Z"/>
      <path fill="#48374d" d="m5 21 4 2v5l-4-2zm14 7 4 2v5l-4-2z"/>
      <path fill="#fdb5ab" d="m4 29 6-3 12 6-6 3v8L4 37z"/>
      <path fill="#a85369" d="m16 35 6-3v8l-6 3zM6 32l3 1.5v3L6 35zm6 3 3 1.5v3L12 38z"/>
    </g>
    <g v-else-if="kind === 'fox'">
      <path fill="#b6532f" d="m4 18 19-9 21 9v17l-20 10-20-10z"/>
      <path fill="#f08a3d" d="M4 18 23 9l21 9-20 10v17L4 35z"/>
      <path fill="#7b402d" d="M5 16V5l9 4v10zm19 9V13l10-5v12z"/>
      <path fill="#ef843e" d="M5 17V9l8 4v8zm19 8v-8l7-4v9z"/>
      <path fill="#ffedc7" d="m4 28 6 3 5-2 9 5v11L4 35z"/>
      <path fill="#393342" d="M6 23h4v4H6zm13 6h4v4h-4zm-10 1 6 3v5l-6-3z"/>
    </g>
    <g v-else-if="kind === 'craftingTable'">
      <path fill="#9b592f" d="M4 14 24 4l20 10v22L24 46 4 36z"/>
      <path fill="#64382c" d="m24 24 20-10v22L24 46z"/>
      <path fill="#eab36d" d="m7 20 14 7v14L7 34z"/>
      <path fill="#b97843" d="m27 27 14-7v14l-14 7z"/>
      <path fill="#915231" d="m10 22 3 1.5v13L10 35zm6 3 3 1.5v13l-3-1.5z"/>
      <path fill="#593631" d="M4 14 24 4l20 10-20 10Z"/>
      <path fill="#dc8644" d="M8 14 24 6l16 8-16 8z"/>
      <path stroke="#733b2c" stroke-width="1.8" d="m13 11.5 16 8M19 8.5l16 8m0-5-16 8m10-11-16 8"/>
      <path fill="#66372a" d="m9 24 4 2v8l-4-2zm22 1 4-2v12l-4 2z"/>
      <path fill="#dad6c1" d="m7 20 9 4v5l-9-4zm10 9 4 2v9l-4-2zm11-4 10-5v5l-10 5z"/>
      <path fill="#979a9d" d="m28 28 10-5v3l-10 5z"/>
    </g>
    <g v-else-if="kind === 'redstoneTorch'">
      <path fill="#85482d" d="M19 19h10v24l-5 3-5-3z"/>
      <path fill="#d58a47" d="m19 19 5 3v24l-5-3z"/>
      <path fill="#ae6336" d="m19 33 5 3v4l-5-3z"/>
      <path fill="#ad2f30" d="M12 13 24 7l12 6v13l-12 6-12-6z"/>
      <path fill="#ed4640" d="m12 13 12 6v13l-12-6z"/>
      <path fill="#ff7653" d="M12 13 24 7l12 6-12 6z"/>
      <path fill="#ffb454" d="m16 13 8-4 8 4v8l-8 4-8-4z"/>
      <path fill="#fff0a2" d="M16 13 24 9l8 4-8 4zm0 0 5 2.5v6L16 19z"/>
      <path fill="#ff4e4b" d="M5 9h5v5H5zm16-8h5v4h-5zm15 3h4v5h-4zm3 16h5v5h-5zM5 24h4v4H5z"/>
    </g>
    <g v-else-if="kind === 'piston'">
      <path fill="#818994" d="M4 27 24 17l20 10v9L24 46 4 36z"/>
      <path fill="#50586a" d="m24 37 20-10v9L24 46z"/>
      <path fill="#a8b2bc" d="M4 27 24 17l20 10-20 10z"/>
      <path fill="#414453" d="m11 27 13-6 13 6-13 7zm18 10 6-3v6l-6 3zm9-3 6-3v4l-6 3z"/>
      <path fill="#616a7c" d="m4 31 5 2.5v5L4 36zm9 2 7 3.5v5L13 38z"/>
      <path fill="#a56534" d="M18 12h12v17l-6 3-6-3z"/>
      <path fill="#e5a754" d="m18 14 6 3v15l-6-3z"/>
      <path fill="#ce8540" d="M4 9 24 1l20 8v6L24 23 4 15z"/>
      <path fill="#8f512e" d="m24 17 20-8v6L24 23z"/>
      <path fill="#ffd58a" d="M4 9 24 1l20 8-20 8z"/>
      <path fill="#eeb058" d="M10 6.6l20 8 3-1.2-20-8zm9-3.6 20 8 3-1.2-20-8z"/>
      <path fill="#e2e6e4" d="m4 9 4-1.6 20 8-4 1.6zm16-6.4 4-1.6 20 8-4 1.6z"/>
      <path fill="#acb6bb" d="m4 9 4 1.6v6L4 15zm16 6.4 4 1.6 4-1.6v6L24 23l-4-1.6zm20-4.8 4-1.6v6l-4 1.6z"/>
    </g>
    <g v-else-if="kind === 'tnt'">
      <path fill="#e94b3d" d="M4 14 24 4l20 10v22L24 46 4 36z"/>
      <path fill="#aa302f" d="m24 24 20-10v22L24 46z"/>
      <path fill="#ff7c59" d="M4 14 24 4l20 10-20 10z"/>
      <path fill="#ba3930" d="m8 16 4 2v22l-4-2zm8 4 4 2v22l-4-2z"/>
      <path fill="#832934" d="m28 22 4-2v22l-4 2zm8-4 4-2v22l-4 2z"/>
      <path fill="#fff2d9" d="m4 20 20 10v10L4 30z"/>
      <path fill="#d9c1b4" d="m24 30 20-10v10L24 40z"/>
      <path fill="#44313a" transform="matrix(1 .5 0 1 5 21.5)" d="M0 0h5v2H3.5v5h-2V2H0zm6 0h2l2 3V0h2v7h-2L8 4v3H6zm7 0h5v2h-1.5v5h-2V2H13z"/>
      <path fill="#442932" transform="matrix(1 -.5 0 1 25 31.5)" d="M0 0h5v2H3.5v5h-2V2H0zm6 0h2l2 3V0h2v7h-2L8 4v3H6zm7 0h5v2h-1.5v5h-2V2H13z"/>
      <path fill="#d84032" d="m9 14 5-2.5 5 2.5-5 2.5zm10-5 5-2.5 5 2.5-5 2.5zm0 10 5-2.5 5 2.5-5 2.5zm10-5 5-2.5 5 2.5-5 2.5z"/>
      <path fill="#4b3540" d="m17 14 7-3.5 7 3.5-7 3.5z"/>
    </g>
    <g v-else-if="kind === 'observer'">
      <path fill="#969da6" d="M4 14 24 4l20 10v22L24 46 4 36z"/>
      <path fill="#515b6b" d="m24 24 20-10v22L24 46z"/>
      <path fill="#c4c8cd" d="M4 14 24 4l20 10-20 10z"/>
      <path fill="#6c7483" d="m4 14 20 10v4L4 18zm0 18 20 10v4L4 36z"/>
      <path fill="#d5d6cf" d="m6 19 16 8v10l-16-8z"/>
      <path fill="#343646" d="m7 22 5 2.5v5L7 27zm10 5 5 2.5v5L17 32zm-6 3 7 3.5v3L11 33z"/>
      <path fill="#323849" d="m24 27 20-10v4L24 31zm0 11 20-10v4L24 42z"/>
      <path fill="#7e8899" d="m28 29 6-3v5l-6 3zm9 1 7-3.5v4l-7 3.5z"/>
      <path fill="#626b7c" d="m13 16 10-5-5-2 15 1 1 7-5-3-10 5z"/>
    </g>
    <g v-else-if="kind === 'commandBlock'">
      <path fill="#ee9959" d="M4 14 24 4l20 10v22L24 46 4 36z"/>
      <path fill="#b26643" d="m24 24 20-10v22L24 46z"/>
      <path fill="#ffd397" d="M4 14 24 4l20 10-20 10z"/>
      <path fill="#bf7347" d="m4 14 5 2.5v5L4 19zm15 7.5 5 2.5v5l-5-2.5zM4 31l5 2.5v5L4 36zm15 7.5 5 2.5v5l-5-2.5z"/>
      <path fill="#804338" d="m24 24 5-2.5v5L24 29zm15-7.5 5-2.5v5L39 21zM24 41l5-2.5v5L24 46zm15-7.5 5-2.5v5L39 38.5z"/>
      <path fill="#a4503a" d="m7 20 14 7v14L7 34zm5-6 12-6 12 6-12 6z"/>
      <path fill="#fdd497" d="m10 24 8 4v9l-8-4z"/>
      <path fill="#783e37" d="m27 27 14-7v14l-14 7z"/>
      <path fill="#efaf78" d="m29 28 10-5v10l-10 5z"/>
      <path fill="#f2d1c0" d="m16 14 8-4 8 4-8 4zm-6 10 8 4v8l-8-4zm20 4 8-4v8l-8 4z"/>
      <path fill="#d95748" d="m14 28 3 1.5v3L14 31zm17 4 3-1.5v3L31 35zm-8-18 4-2 3 1.5-4 2z"/>
      <path fill="#629c61" d="m10 28 3 1.5v3L10 31zm24-1 3-1.5v3L34 30zm-15-13 3-1.5 3 1.5-3 1.5z"/>
    </g>
    <g v-else-if="kind === 'minecart'">
      <path fill="#383d4b" d="M8 29h31v8l-15 8H15L8 39z"/>
      <path fill="#616979" d="m8 32 5 2v7l-5-2zm9 4 6 3v7l-6-3zm16-1 6-3v6l-6 3z"/>
      <path fill="#87919e" d="M2 16 26 4l20 10-4 19-20 10-17-9z"/>
      <path fill="#4b5362" d="m22 26 24-12-4 19-20 10z"/>
      <path fill="#cad1d8" d="M2 16 26 4l20 10-24 12z"/>
      <path fill="#404452" d="M9 16 26 8l13 6-17 8z"/>
      <path fill="#687789" d="M9 16 26 8v6l-10 5z"/>
      <path fill="#aeb9c1" d="m3 21 19 10v4L4 26z"/>
      <path fill="#727f8e" d="m22 31 23-12-1 5-22 11z"/>
      <path fill="#454c60" d="m7 27 4 2v4l-4-2zm8 4 4 2v4l-4-2z"/>
    </g>
    <g v-else-if="kind === 'melon'">
      <path fill="#26844c" d="M3 13 15 7l30 15v8l-5 8-12 6h-8L9 38l-6-11z"/>
      <path fill="#57b950" d="M3 13 34 28v8l-6 8h-8L9 38l-6-11z"/>
      <path fill="#a4e453" d="M3 13 34 28v5l-7 7h-7L9 33l-6-10z"/>
      <path fill="#2e9749" d="m36 27 5-3v12l-5 3z"/>
      <path fill="#ff695f" d="M3 13 15 7l30 15-11 6z"/>
      <path fill="#e84449" d="M3 13 34 28l-7 7h-7L9 28z"/>
      <path fill="#ff9694" d="M3 13 15 7l4 2-11 6zm26 13 11-6 5 2-11 6z"/>
      <path fill="#60313d" d="m11 20 4 2v5l-4-2zm10 5 4 2v5l-4-2zm-4-10 5-2 3 2-4 2z"/>
    </g>
    <g v-else-if="kind === 'carrot'">
      <path fill="#439049" d="M26 21V6h5V2h5v8l-3 5 8-3v5h5v5h-9l-6 4z"/>
      <path fill="#83c84e" d="M24 15V6h5V2h4v8h-3v9zm6 2 5-9h5V5h6v7l-10 6z"/>
      <path fill="#de6322" d="M22 12h7v5h6v4h4v6L7 45H3v-6z"/>
      <path fill="#fc9131" d="M22 12h7v5h5v6L8 41H3v-3z"/>
      <path fill="#ffc650" d="M22 12h7v4h-5l-6 6-3-1zm-8 12 4 4-9 6-1-3z"/>
      <path fill="#c15222" d="m21 18 6 6-3 3-6-6zM12 30l5 5-3 2-4-5z"/>
    </g>
    <g v-else-if="kind === 'cake'">
      <path fill="#bb663b" d="M3 19 24 9l21 10v15L24 45 3 34z"/>
      <path fill="#8e4532" d="m24 29 21-10v15L24 45z"/>
      <path fill="#ffe5c7" d="m3 26 21 10v4L3 30z"/>
      <path fill="#e5ae89" d="m24 36 21-10v4L24 40z"/>
      <path fill="#ffece2" d="M3 17 24 7l21 10v6l-21 9v2l-6-3v-3l-5-2v4l-6-3v-3l-4-2z"/>
      <path fill="#e7bfbb" d="m24 27 21-10v6l-4 2v3l-6 3v-4l-5 3v3l-6 3z"/>
      <path fill="#fff7ea" d="M3 17 24 7l21 10-21 10z"/>
      <path fill="#df4045" d="m10 17 5-2.5 5 2.5-5 2.5zm9 4 5-2 5 2-5 2.5zm0-9 5-2.5 5 2.5-5 2.5zm9 5 5-2.5 5 2.5-5 2.5z"/>
    </g>
    <g v-else-if="kind === 'pumpkin'">
      <path fill="#ee8423" d="M4 14 24 4l20 10v22L24 46 4 36z"/>
      <path fill="#b75820" d="m24 24 20-10v22L24 46z"/>
      <path fill="#ffb437" d="M4 14 24 4l20 10-20 10z"/>
      <path fill="#d66c1d" d="m8 16 4 2v22l-4-2zm9 4.5 4 2v22l-4-2zm12 1 5-2.5v22l-5 2.5zm9-4.5 4-2v22l-4 2z"/>
      <path fill="#ef8b22" d="M12 10l4-2 20 10-4 2zM12 18 32 8l4 2-20 10z"/>
      <path fill="#666338" d="M19 13V5l9-2v10l-5 3z"/>
      <path fill="#919041" d="M19 5l5-3 4 1-5 4v9l-4-3z"/>
      <path fill="#973c22" d="m6 19 6 3v6l-6-3zm10 5 6 3v6l-6-3zM6 28l5 2.5v3l6 3v-3l5 2.5v6L6 34z"/>
      <path fill="#fff178" d="m6 21 5 2.5v4L6 25zm10 5 5 2.5v4L16 30zM6 29l4 2v3l8 4v-3l4 2v4l-16-8z"/>
    </g>
    <g v-else-if="kind === 'panda'">
      <path fill="#b4bdc7" d="M3 15 21 6l24 11v18l-18 10L3 34z"/>
      <path fill="#f2f0e6" d="m3 15 24 11v19L3 34z"/>
      <path fill="#fffdf2" d="M3 15 21 6l24 11-18 9z"/>
      <path fill="#333342" d="M5 14V6l5-3 8 4v8l-5 3zm18 8v-9l6-3 8 4v9l-6 3z"/>
      <path fill="#525366" d="M5 6l8 4v8l-8-4zm18 7 8 4v9l-8-4z"/>
      <path fill="#797b8e" d="M5 6l5-3 8 4-5 3zm18 7 6-3 8 4-6 3z"/>
      <path fill="#30313e" d="m4 22 4 2v-3l5 2.5V30l-4-2v3l-5-2zm13 3 5 2v3l4 2v6l-5-2v-3l-4-2z"/>
      <path fill="#e2dfd7" d="m9 31 4-2 9 4-4 2v6l-9-4z"/>
      <path fill="#9497a1" d="m18 35 4-2v5l-4 3z"/>
      <path fill="#30313e" d="m11 32 5 2v3l-5-2z"/>
      <path fill="#fff" d="M8 24h2v2H8zm12 6h2v2h-2z"/>
    </g>
    <g v-else-if="kind === 'axolotl'">
      <path fill="#c7407e" d="M13 26 5 25v-5H1v-5h7V8h5v6l6 2v10zm17-13 6-8h5v7h-3v7l8 4v6l-10-4z"/>
      <path fill="#f06b9f" d="M1 14h6v4H1zm7-8h5v6H8zm29-2h5v5h-5z"/>
      <path fill="#db7296" d="M7 21 24 12l18 8v13L26 42 7 33z"/>
      <path fill="#ffadbc" d="m7 21 20 9v12L7 33z"/>
      <path fill="#ffd0c8" d="M7 21 24 12l18 8-15 10z"/>
      <path fill="#ff958a" d="m11 19 5-3 4 2-5 3zm12-4 4-2 7 3-4 2z"/>
      <path fill="#7c3f57" d="m8 25 4 2v4l-4-2zm13 6 4 2v4l-4-2z"/>
      <path fill="#d26178" d="m14 32 5 2v2l-5-2z"/>
      <path fill="#c33e76" d="M30 33V22h5v-7h5v10l-5 3h7v-4h5v9h-9l6 4v6l-11-6z"/>
      <path fill="#ff79a5" d="M30 30v-9h5v-6h4v9l-5 3v5zm6 0 7-4v-3h4v7l-7 3zm1 7 6 2v4l-6-2z"/>
    </g>
    <g v-else-if="kind === 'cat'">
      <path fill="#323344" d="M4 17 22 8l22 9v18L26 45 4 35z"/>
      <path fill="#4d4f62" d="m4 17 22 10v18L4 35z"/>
      <path fill="#6c6e84" d="M4 17 22 8l22 9-18 10Z"/>
      <path fill="#343344" d="M5 17V4l5-2 7 4v13l-5 2zm16 7V11l5-2 8 3v12l-6 3z"/>
      <path fill="#505065" d="M5 4l8 4v13l-8-4zm16 7 8 4v13l-8-4z"/>
      <path fill="#c58390" d="M7 9l4 2v6l-4-2zm16 7 4 2v6l-4-2z"/>
      <path fill="#ffd85d" d="m5 22 7 3v6l-7-3zm13 6 7 3v6l-7-3z"/>
      <path fill="#262335" d="m8 23 2 1v6l-2-1zm13 6 2 1v6l-2-1z"/>
      <path fill="#ef9b98" d="m12 31 6 3v4l-6-3z"/>
      <path fill="#b3b2bd" d="m2 30 8 3v2l-8-3zm17 7 10 3v2l-10-3z"/>
    </g>
    <g v-else-if="kind === 'creeper'">
      <path fill="#68b54b" d="M4 14 24 4l20 10v22L24 46 4 36z"/>
      <path fill="#387b44" d="m24 24 20-10v22L24 46z"/>
      <path fill="#96dc65" d="M4 14 24 4l20 10-20 10z"/>
      <path fill="#b5ed78" d="m4 14 10-5 5 2.5-5 2.5 5 2.5-5 2.5zm19 5 6-3 5 2.5-6 3z"/>
      <path fill="#63b458" d="m19 9 5-2.5L34 12l-5 2.5zM28 24l5-2.5v6L28 30zm5 4 6-3v6l-6 3zm-8 10 5-2.5V41L25 44z"/>
      <path fill="#8fd263" d="m4 14 5 2.5v5L4 19zm10 5 5 2.5v5l-5-2.5zm-5 6 5 2.5v5L9 30zm10 11 5 2.5V44l-5-2.5z"/>
      <path fill="#244f39" d="m39 18 5-2.5v6L39 24zm-5 17 5-2.5v6L34 41z"/>
      <path fill="#1f302c" transform="matrix(1 .5 0 1 4 14)" d="M2 4h6v6H2zm10 0h6v6h-6zm-5 6h6v3h3v8h-4v-3H8v3H4v-8h3z"/>
    </g>
    <g v-else-if="kind === 'enderman'">
      <path fill="#222033" d="M5 15 24 6l19 9v21L24 45 5 36z"/>
      <path fill="#403d54" d="m5 15 19 9v21L5 36z"/>
      <path fill="#58556d" d="M5 15 24 6l19 9-19 9z"/>
      <path fill="#302b42" d="m29 24 6-3v6l-6 3zm5 9 7-3.5v5l-7 3.5z"/>
      <path fill="#ecc2ff" d="m5 22 8 4v5l-8-4zm11 5 8 4v5l-8-4z"/>
      <path fill="#b447e1" d="m7 23 4 2v5l-4-2zm11 5 4 2v5l-4-2z"/>
      <path fill="#c47bff" d="M4 6h4v4H4zm31-3h5v5h-5zm6 21h5v5h-5zM8 39h4v4H8z"/>
      <path fill="#864cb8" d="M13 2h3v3h-3zm18 35h4v4h-4zM1 30h3v3H1z"/>
    </g>
    <g v-else>
      <path fill="#5cad72" d="m4 14 20-10 20 10v22L24 46 4 36z"/>
      <path fill="#b4e78c" d="m4 14 20-10 20 10-20 10Z"/>
      <path fill="#88cf78" d="m4 14 20 10v22L4 36Z"/>
      <path fill="#30704e" d="m6 21 6 3v6l-6-3zm11 5 5 2.5v6L17 32zm-6 5 6 3v4l-6-3z"/>
      <path fill="#d8ffb8" d="m9 14 8-4 5 2-8 4zm18 12 4-2v9l-4 2z"/>
    </g>
  </svg>
</template>

<style scoped>
.project-icon {
  width: var(--icon-size, 34px);
  height: var(--icon-size, 34px);
  flex: none;
  object-fit: cover;
  border-radius: 17%;
  overflow: hidden;
  vertical-align: middle;
}
</style>

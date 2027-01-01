# ModLattice 2

<div align="center">

<img src="/src/start/mark.svg" width="144" alt="ModLattice 2" />

**Un editor de escritorio para crear complementos de Minecraft Bedrock y mods de Java Edition**

[简体中文](/README.md) | [English](/docs/README_en.md) | [日本語](/docs/README_ja.md) | Español | [العربية](/docs/README_ar.md)

[![GitHub Stars](https://img.shields.io/github/stars/Yanxiyimengya/ModLattice2?style=flat&logo=github&label=Stars)](https://github.com/Yanxiyimengya/ModLattice2/stargazers)
[![Bilibili](https://img.shields.io/badge/Bilibili-烟汐忆梦_YM-FF8800.svg?style=flat-square)](https://space.bilibili.com/481430814)

</div>

ModLattice 2 es un editor de mods que permite crear y editar objetos, bloques y entidades de Minecraft, así como sus texturas, modelos y scripts. El editor genera los archivos para cada plataforma de destino y comprueba su compatibilidad.

La integración nativa de MCP permite a agentes externos controlar el editor para desarrollar mods.

## Inicio rápido

1. Instala Node.js 24. En la raíz de este repositorio, ejecuta `npm ci`, `npm run setup:electron` y [`npm start`](/docs/development.md) en ese orden. El editor se compila automáticamente la primera vez que lo inicias.
2. Selecciona **New Project** en la pantalla de inicio e indica el nombre, el espacio de nombres y la carpeta de destino. Para abrir un proyecto existente, selecciona **Open Project Folder** y elige la carpeta que contiene `modlattice.json`.
3. Crea un objeto en **Project Resources** y configura sus componentes en el **Inspector**. Guarda los cambios y elige la plataforma de destino en **Project → Export Package…**.

## Ejemplo

Arrastra un modelo de Bedrock (`.geo.json`), su textura PNG y su archivo de animación (`.animation.json`) a **Project Resources**. Abre la animación y selecciona un clip encima de la línea de tiempo. Pulsa la **barra espaciadora** para reproducir o pausar la animación, o arrastra el cabezal de reproducción para ver la pose en cualquier instante. La imagen muestra la animación de reposo `idle` del ciervo Mosslight.

![Mosslight y las pistas de su animación de reposo en ModLattice 2](/docs/assets/mosslight.png)

## Formatos compatibles

- **Bedrock Edition** — Paquetes de comportamiento y de recursos, complementos, mundos y plantillas de mundo (`.mcpack`, `.mcaddon`, `.mcworld`, `.mctemplate`).
- **Java Edition** — Exporta mods de Minecraft como archivos JAR para Fabric, Forge y NeoForge.
- **Modelos y animaciones** — Geometría de Bedrock, fotogramas clave de los huesos y controladores de animación.
- **Texturas y audio** — Importación de archivos PNG, TGA, JPEG, WebP, OGG y WAV.
- **Scripts** — JavaScript y TypeScript. Pulsa **Shift+F1** en el editor de scripts para consultar los parámetros del miembro situado bajo el cursor y las plataformas que lo admiten.

## Donaciones

Si quieres apoyar el desarrollo del proyecto, visita la [página de donaciones](https://github.com/Yanxiyimengya/Donate).

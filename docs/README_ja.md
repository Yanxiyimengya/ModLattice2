# ModLattice 2

<div align="center">

<img src="/src/start/mark.svg" width="144" alt="ModLattice 2" />

**Minecraft 統合版のアドオンと Java 版の MOD を作成するデスクトップエディター**

[简体中文](/README.md) | [English](/docs/README_en.md) | 日本語 | [Español](/docs/README_es.md) | [العربية](/docs/README_ar.md)

[![GitHub Stars](https://img.shields.io/github/stars/Yanxiyimengya/ModLattice2?style=flat&logo=github&label=Stars)](https://github.com/Yanxiyimengya/ModLattice2/stargazers)
[![Bilibili](https://img.shields.io/badge/Bilibili-烟汐忆梦_YM-FF8800.svg?style=flat-square)](https://space.bilibili.com/481430814)

</div>

ModLattice 2 は、Minecraft のアイテム、ブロック、エンティティと、それらのテクスチャ、モデル、スクリプトを作成・編集できる MOD エディターです。対象のプラットフォームごとにファイルを生成し、互換性を確認します。

MCP に標準対応しているため、外部のエージェントからエディターを操作して MOD を開発できます。

## クイックスタート

1. Node.js 24 をインストールし、このリポジトリのルートで `npm ci`、`npm run setup:electron`、[`npm start`](/docs/development.md) を順に実行します。初回起動時にエディターが自動的にビルドされます。
2. ホーム画面で **New Project** を選び、プロジェクト名、名前空間、保存先を指定します。既存のプロジェクトを開くには、**Open Project Folder** で `modlattice.json` を含むフォルダーを選びます。
3. **Project Resources** でアイテムを作成し、**Inspector** でコンポーネントを設定します。変更を保存し、**Project → Export Package…** で出力先のプラットフォームを選びます。

## サンプル

統合版のモデル（`.geo.json`）、PNG テクスチャ、アニメーションファイル（`.animation.json`）を **Project Resources** にドラッグします。アニメーションを開き、タイムラインの上部でクリップを選びます。**スペースキー** で再生と一時停止を切り替え、再生ヘッドをドラッグして任意の時点のポーズを確認できます。下の画像は、鹿のキャラクター「Mosslight」の待機モーション `idle` です。

![ModLattice 2 で表示した Mosslight と待機モーションのトラック](/docs/assets/mosslight.png)

## 対応形式

- **統合版** — ビヘイビアーパック、リソースパック、アドオン、ワールド、ワールドテンプレート（`.mcpack`、`.mcaddon`、`.mcworld`、`.mctemplate`）。
- **Java 版** — Minecraft の MOD を Fabric、Forge、NeoForge 向けの JAR ファイルとして出力できます。
- **モデルとアニメーション** — 統合版のジオメトリ、ボーンのキーフレーム、アニメーションコントローラー。
- **テクスチャとオーディオ** — PNG、TGA、JPEG、WebP、OGG、WAV のインポートに対応。
- **スクリプト** — JavaScript と TypeScript に対応。スクリプトエディターで **Shift+F1** を押すと、カーソル位置のメンバーの引数と対応プラットフォームを確認できます。

## 寄付

開発を支援していただける方は、[寄付ページ](https://github.com/Yanxiyimengya/Donate)をご覧ください。

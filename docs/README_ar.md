<div dir="rtl">

# ModLattice 2

<div align="center">

<img src="/src/start/mark.svg" width="144" alt="ModLattice 2" />

**محرّر لسطح المكتب لإنشاء إضافات Minecraft Bedrock وتعديلات Java Edition**

[简体中文](/README.md) | [English](/docs/README_en.md) | [日本語](/docs/README_ja.md) | [Español](/docs/README_es.md) | العربية

[![GitHub Stars](https://img.shields.io/github/stars/Yanxiyimengya/ModLattice2?style=flat&logo=github&label=Stars)](https://github.com/Yanxiyimengya/ModLattice2/stargazers)
[![Bilibili](https://img.shields.io/badge/Bilibili-烟汐忆梦_YM-FF8800.svg?style=flat-square)](https://space.bilibili.com/481430814)

</div>

ModLattice 2 هو محرّر تعديلات يتيح لك إنشاء عناصر Minecraft وكتلها وكياناتها وتحريرها، إلى جانب خاماتها ونماذجها وبرامجها النصية. يُنشئ المحرّر الملفات لكل منصة مستهدفة ويتحقق من توافقها معها.

يتيح دعم بروتوكول MCP المدمج للوكلاء الخارجيين التحكّم في المحرّر لتطوير التعديلات.

## البدء السريع

1. ثبّت Node.js 24، ثم نفّذ الأوامر `npm ci` و`npm run setup:electron` و[`npm start`](/docs/development.md) بهذا الترتيب من المجلد الجذر للمستودع. يُبنى المحرّر تلقائيًا عند تشغيله لأول مرة.
2. اختر **New Project** من الشاشة الرئيسية، وحدّد اسم المشروع ونطاق الأسماء ومجلد الحفظ. لفتح مشروع موجود، اختر **Open Project Folder** ثم حدّد المجلد الذي يحتوي على `modlattice.json`.
3. أنشئ عنصرًا في **Project Resources** واضبط مكوّناته في لوحة **Inspector**. احفظ التغييرات ثم اختر **Export Package…** من قائمة **Project** لتحديد المنصة المستهدفة.

## المثال

اسحب نموذجًا من إصدار Bedrock (`.geo.json`) مع ملف الخامة بصيغة PNG وملف الحركة (`.animation.json`) إلى **Project Resources**. افتح الحركة واختر مقطعًا من القائمة أعلى الخط الزمني. اضغط على **مفتاح المسافة** للتشغيل أو الإيقاف المؤقت، أو اسحب مؤشر التشغيل لمعاينة الوضعية في أي لحظة. تعرض الصورة حركة السكون `idle` للأيل Mosslight.

![الأيل Mosslight ومسارات حركة السكون في ModLattice 2](/docs/assets/mosslight.png)

## دعم الصيغ

- **Bedrock Edition** — حزم السلوك وحزم الموارد والإضافات والعوالم وقوالب العوالم (`.mcpack` و`.mcaddon` و`.mcworld` و`.mctemplate`).
- **Java Edition** — تصدير تعديلات Minecraft بصيغة JAR لكل من Fabric وForge وNeoForge.
- **النماذج والحركات** — نماذج Bedrock الهندسية والإطارات المفتاحية للعظام ووحدات التحكم في الحركة.
- **الخامات والصوت** — استيراد ملفات PNG وTGA وJPEG وWebP وOGG وWAV.
- **البرامج النصية** — يدعم المحرّر JavaScript وTypeScript. اضغط على **Shift+F1** في محرّر البرامج النصية لعرض معاملات العضو عند موضع المؤشر والمنصات التي تدعمه.

## التبرعات

إذا كنت ترغب في دعم تطوير المشروع، تفضّل بزيارة [صفحة التبرعات](https://github.com/Yanxiyimengya/Donate).

</div>

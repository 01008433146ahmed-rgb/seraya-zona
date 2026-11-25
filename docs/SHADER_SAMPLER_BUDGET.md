# SHADER_SAMPLER_BUDGET — Аудит текстурных сэмплеров `shaders3d.js`

Ревизия всех `uniform sampler2D` / `samplerCube` в [shaders3d.js](../src/view/engine3d/shaders3d.js) и привязок текстурных юнитов в [renderer3d.js](../src/view/engine3d/renderer3d.js).

## 1. Итог ревизии и почему аудитор ранее показывал `14/15`

- **Реальный максимум на одну WebGL-программу:** **`7 / 15`** (`pbrMain`), второй по нагрузке — **`3 / 15`** (`postComposite`).
- **Суммарно по всем 9 независимым программам в файле:** `14` объявлений `sampler2D` (`7 + 0 + 0 + 1 + 1 + 0 + 1 + 1 + 3 = 14`).
- **Причина прошлого показания `14/15`:** в `shaders3d.js` каждый фрагментный шейдер объявляется через конкатенацию `const *_FRAG = PRECISION_HEADER + \`...\``, а старый regex в `check_engine_invariants.mjs` (`FRAG\s*=\s*\``) не распознавал префикс `PRECISION_HEADER +` и складывал все сэмплеры всего файла в один счётчик.
- **Упаковка каналов:** ни один из 14 слотов не тратится на «пустую» одноканальную R8-маску — `roughness` уже упакован в альфа-канал `uNorm0.a`, `uNorm1.a`, `uNorm2.a`; `uShadowMap` использует RG16-упаковку глубины; `uFoliageTex` и `uVfxTex` являются полноценными RGBA-атласами; `uDepthTex` — аппаратный `DEPTH_COMPONENT24` depth-attachment FBO (не может быть объединён с цветовыми FBO). Перепаковка шейдеров не требуется и сохраняет 100% детерминизм рендера.

## 2. Поштучная карта всех 9 программ и 14 слотов (`shaders3d.js`)

| # | Программа (`ShaderSuite3D`) | Фрагментный шейдер | Кол-во сэмплеров | Юнит (`gl.TEXTURE*`) | Uniform | Формат / Каналы | Назначение |
|---:|---|---|---:|---|---|---|---|
| 1 | `pbrMain` | `PBR_FRAG` (L62–471) | **7 / 15** | `TEXTURE0` | `uShadowMap` | RGBA8 (RG16 depth) | 2048×2048 directional shadow map (PCF 3×3) |
| 2 | `pbrMain` | `PBR_FRAG` | — | `TEXTURE1` | `uTex0` | RGB (RGBA8) | Бетон / бронесталь (`uMatHint=1`) albedo |
| 3 | `pbrMain` | `PBR_FRAG` | — | `TEXTURE2` | `uNorm0` | **RGBA8 (XYZ=Normal, A=Roughness)** | Нормали + шероховатость материала 0 |
| 4 | `pbrMain` | `PBR_FRAG` | — | `TEXTURE3` | `uTex1` | RGB (RGBA8) | Мокрый фронтовой асфальт albedo |
| 5 | `pbrMain` | `PBR_FRAG` | — | `TEXTURE4` | `uNorm1` | **RGBA8 (XYZ=Normal, A=Roughness)** | Нормали + шероховатость материала 1 |
| 6 | `pbrMain` | `PBR_FRAG` | — | `TEXTURE5` | `uTex2` | RGB (RGBA8) | Грунт / стерня Донбасса albedo |
| 7 | `pbrMain` | `PBR_FRAG` | — | `TEXTURE6` | `uNorm2` | **RGBA8 (XYZ=Normal, A=Roughness)** | Нормали + шероховатость материала 2 |
| — | `shadowDepth` | `SHADOW_FRAG` (L483–493) | **0 / 15** | — | — | — | Запись глубины в `shadowTex` (RG16) |
| — | `waterRiver` | `WATER_FRAG` (L523–622) | **0 / 15** | — | — | — | Процедурная река, отражения и пена |
| 8 | `foliageCards` | `FOLIAGE_FRAG` (L655–719) | **1 / 15** | `TEXTURE0` | `uFoliageTex` | RGBA8 (RGB + alpha cutout) | 512×512 атлас ветвей/крон |
| 9 | `vfxBillboards` | `VFX_FRAG` (L740–758) | **1 / 15** | `TEXTURE0` | `uVfxTex` | RGBA8 (RGB + alpha) | Атлас дыма/искр/билбордов и лент VFX |
| — | `tacticalOverlay` | `OVERLAY_FRAG` (L789–830) | **0 / 15** | — | — | — | Процедурные 3D-дуги, штриховка ЛПВ и купола РЭБ |
| 10 | `bloomExtract` | `BLOOM_EXTRACT_FRAG` (L843–857) | **1 / 15** | `TEXTURE0` | `uSceneTex` | RGBA8 | Основной цветовой буфер сцены (HDR bright-pass) |
| 11 | `bloomBlur` | `BLOOM_BLUR_FRAG` (L859–872) | **1 / 15** | `TEXTURE0` | `uTex` | RGBA8 | Ping-pong размытие bloom (`bloomTexA`/`B`) |
| 12 | `postComposite` | `POST_COMPOSITE_FRAG` (L874–1009) | **3 / 15** | `TEXTURE0` | `uSceneTex` | RGBA8 | Итоговый цвет сцены |
| 13 | `postComposite` | `POST_COMPOSITE_FRAG` | — | `TEXTURE1` | `uBloomTex` | RGBA8 | Полуразмерный bloom |
| 14 | `postComposite` | `POST_COMPOSITE_FRAG` | — | `TEXTURE2` | `uDepthTex` | `DEPTH_COMPONENT24` | Аппаратный Z-буфер (SSAO + контуры NVG/FLIR) |

## 3. Жёсткие пороги защиты (`check_engine_invariants.mjs`)

- **Запас прочности `pbrMain`:** свободно **8 слотов** до порога предупреждения (7 занято из 14) и **8 слотов** до жёсткого запрета (`>= 15`).
- **Автоматическая защита в `.agents/skills/greyzone-core-guard/scripts/check_engine_invariants.mjs`:**
  - Попрограммный разбор всех `const *_FRAG = (PREFIX + )* \`...\`` блоков.
  - **`>= 14` сэмплеров в одной программе:** жёсткое предупреждение (`shader-sampler-near-limit`) с рекомендацией упаковать скалярные маски (AO/Roughness/Metalness/Wear) в каналы RGBA существующих карт.
  - **`>= 15` сэмплеров в одной программе:** прямой запрет (`shader-sampler-limit`, `exit code 1`) для гарантии совместимости с WebGL2/ANGLE (`MAX_TEXTURE_IMAGE_UNITS = 16`).
- **Правило добавления новых эффектов в `pbrMain`:** новые маски (грязь, ожоги, влажность, износ) сначала паковать в альфа-каналы `uTex0.a` / `uTex1.a` / `uTex2.a` (сейчас используются только `.rgb`) или вычислять процедурно, не расходуя новые `sampler2D`.

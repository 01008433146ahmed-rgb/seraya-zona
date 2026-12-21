---
description: Ежедневный глубокий аудит находок 3-часового радара GitHub (C:\Project\radar\sandbox\) и выработка патчей внедрения в seraya-zona и Минспорт
---

# Radar Review Workflow (`/radar-review`)

1. Прочитай свежую сводку `C:\Project\radar\sync\RADAR_IDEAS.md` и `C:\Project\radar\proposals\latest_evaluation.json`.
2. Для каждого кандидата со статусом `CANDIDATE_READY` в `C:\Project\radar\sandbox\`:
   - Проверь совместимость с инвариантами движка («Серая Зона»: чистота `src/core/`, `< 16` фрагментных сэмплеров, 0 внешних CDN) и железом GTX 1080 Ti (запрет `bfloat16` / `flash-attn`, VRAM `< 7.5 ГБ`).
   - Проверь черновик обновлений навыков в `C:\Project\radar\proposals\skill_updates_draft.md`.
3. Сформируй короткий инженерный план внедрения (максимум 3 самых полезных улучшения) с точным указанием файлов и тестов.
4. При одобрении изменений обнови соответствующие `SKILL.md` и синхронизируй `C:\Project\radar\gdrive_sync.py`.

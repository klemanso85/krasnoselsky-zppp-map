# CLAUDE.md

При работе с этим репозиторием **обязательно** сначала прочитайте:
1. [`AGENTS.md`](AGENTS.md) — канонические правила проекта, карта файлов, известные ограничения и команды проверки.
2. [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — архитектура, схемы данных `shelters.json` / `addresses.json`, роутинг и параметры URL.
3. [`docs/ROADMAP.md`](docs/ROADMAP.md) — текущий статус и приоритетные задачи развития.

## Быстрые команды (Windows PowerShell 5.1)

```powershell
# Проверка кода и данных перед коммитом
python -m py_compile scripts\prepare_shelters.py scripts\validate_data.py; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
python scripts\validate_data.py; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node --check app.js; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# Локальный сервер
python -m http.server 8080 --bind 127.0.0.1
```

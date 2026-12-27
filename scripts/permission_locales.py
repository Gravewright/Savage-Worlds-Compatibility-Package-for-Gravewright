import json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
MESSAGES=json.loads(r'''{"en":{"permission.about":"About","permission.officialRules":"Official Savage Worlds rules"},"pt-BR":{"permission.about":"Sobre","permission.officialRules":"Regras oficiais de Savage Worlds"},"es":{"permission.about":"Acerca de","permission.officialRules":"Reglas oficiales de Savage Worlds"}}''')
for locale, additions in MESSAGES.items():
    path=ROOT/'locales'/f'{locale}.json'
    values=json.loads(path.read_text(encoding='utf-8-sig'))
    for key, value in additions.items():
        values.setdefault(key, value)
    path.write_text(json.dumps(values,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')

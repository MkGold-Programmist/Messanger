export const WORK_TEMPLATES = [
  {
    "id": "status",
    "label": "Статус работы",
    "description": "Что сделано / что дальше / препятствия",
    "text": "**Сделано:**\n\n**Следующий шаг:**\n\n**Препятствия:**\n"
  },
  {
    "id": "meeting",
    "label": "Итоги встречи",
    "description": "Решения, ответственные и сроки",
    "text": "**Итоги встречи**\n\n**Решения:**\n\n**Ответственные:**\n\n**Сроки:**\n"
  },
  {
    "id": "incident",
    "label": "Сообщить о проблеме",
    "description": "Описание, влияние и срочность",
    "text": "**Проблема:**\n\n**Влияние:**\n\n**Что уже проверено:**\n\n**Следующий шаг:**\n"
  },
  {
    "id": "handoff",
    "label": "Передача работы",
    "description": "Контекст, текущий статус и действия",
    "text": "**Контекст:**\n\n**Текущий статус:**\n\n**Что нужно сделать:**\n"
  }
]
export const appendTemplate = (draft, template) => draft.trim() ? draft+'\n\n'+template : template

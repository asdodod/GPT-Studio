const translations = {
  ru: {
    minimizeWindow:'Свернуть', maximizeWindow:'Развернуть', restoreWindow:'Восстановить', closeWindow:'Закрыть окно',
    playShort:'Смотреть ролик', openShortFolder:'Файлы ролика',
    playtestCleanup:'Завершение плейтеста',
    workingPlan:'Рабочий план',openPlan:'Открыть план',planScope:'План по координатам. Результат постройки проверяется отдельно в Studio.',imageUnavailable:'Не удалось открыть сохранённый план.',
    taskStoppedNotice: 'Задача остановлена. Уже применённые изменения в Studio сохранены. Если был запущен playtest, остановите его в Studio.',
    workSummary:'Ход работы',summaryStreaming:'Обновляется…',summaryIncomplete:'Пояснение не было завершено.',
    actions: 'Действия', actionErrors: 'Ошибок', showMoreActions: 'Показать ещё',
    renderSettings: 'Рендеры Blender', renderPreset: 'Стиль', renderStudio: 'Студийный', renderVivid: 'Выразительный', renderClean: 'Нейтральный',
    renderLighting: 'Свет', renderAuto: 'По стилю', renderSoft: 'Мягкий', renderCrisp: 'Контрастный', renderRim: 'Контровой', renderFlat: 'Равномерный',
    renderOutline: 'Обводка', renderHalo: 'Светлый ореол', renderSparkles: 'Искры', renderGlow: 'Свечение бликов', renderGloss: 'Глянец',
    renderScope: 'Для иконок и портретов. Материалы экспортируемой модели сохраняются.',
    visualReview: 'Визуальная проверка',
    newChat: 'Новый чат', search: 'Поиск', chats: 'Чаты', settings: 'Настройки', close: 'Закрыть', menu: 'Меню',
    welcome: 'Что построим?', inspect: 'Изучить игру', build: 'Создать окружение', model3d: 'Создать модель',
    inspectPrompt: 'Изучи открытую игру в Roblox Studio. Расскажи, как устроены скрипты и сцена. Пока ничего не меняй.',
    buildPrompt: 'Создай оригинальное детализированное окружение. Сначала изучи открытую сцену в Roblox Studio.',
    modelPrompt: 'Проверь доступность Blender и помоги создать оригинальную 3D-модель с рендером и экспортом для Roblox.',
    placeholder: 'Что нужно сделать?', attach: 'Добавить файлы', send: 'Отправить', correct: 'Отправить правку', stop: 'Остановить', OTHER_CHAT_RUNNING: 'Другая задача выполняется. Отправьте правку в её чат.', TASK_STOPPED: 'Задача остановлена. Отправьте сообщение ещё раз, чтобы продолжить.',
    models: 'Ресурсы', model: 'Модель', defaultModel: 'По умолчанию', recommended: 'Рекомендуется',
    providers: 'Провайдеры моделей', apiKey: 'API-ключ', saveKey: 'Сохранить ключ', clearKey: 'Удалить ключ',
    generalSettings: 'Общие', oneEngine: 'Для входа достаточно одного аккаунта, Codex или Claude Code.',
    claudeApiKey: 'Ключ Anthropic', claudeKeyMode: 'Используется ключ Anthropic', claudeUseLogin: 'Использовать вход',
    claudeInstallLogin: 'Установить и войти', claudeChecking: 'Проверяю подключение…', claudeInstalling: 'Устанавливаю Claude Code…', claudeTerminal: 'Завершите вход в терминале и браузере.',
    CLAUDE_WINGET_UNAVAILABLE: 'WinGet недоступен. Установите App Installer из Microsoft Store и повторите подключение.',
    CLAUDE_INSTALL_FAILED: 'WinGet не смог установить Claude Code. Проверьте подключение к сети и повторите.',
    CLAUDE_LOGIN_FAILED: 'Вход через Claude Code не завершился. Откройте терминал входа ещё раз.',
    CLAUDE_LOGIN_INCOMPLETE: 'Claude Code не подтвердил вход. Повторите подключение.',
    CLAUDE_MANUAL_INSTALL: 'Автоустановка Claude Code доступна в Windows. На этой системе установите официальный CLI.',
    CLAUDE_MANUAL_LOGIN: 'Выполните claude auth login в терминале и откройте GPT Studio снова.',
    keySaved: 'Ключ сохранён на этом компьютере', keyEnvironment: 'Ключ из переменной окружения', keyMissing: 'Введите API-ключ',
    claudeAvailable: 'Claude Code обнаружен', claudeAuth: 'Используется вход из Claude Code. Можно указать API-ключ.',
    claudeSetup: 'Установка Claude Code ↗', openRouterCatalog: 'Модели OpenRouter ↗',
    openRouterModel: 'ID модели', openRouterVision: 'Модель принимает изображения',
    PROVIDER_NEW_CHAT: 'Для смены провайдера или модели стороннего провайдера откройте новый чат.',
    PROVIDER_TEXT_ONLY: 'Текущая модель принимает только текст. Для разбора изображений создайте чат с моделью, которая их поддерживает.',
    OPENCODE_LOGIN_FAILED: 'Вход в OpenCode не завершён.',
    OPENCODE_NOT_INSTALLED: 'Установите OpenCode CLI и перезапустите GPT Studio.',
    OPENCODE_FREE_LIMIT: 'OpenCode сообщил, что бесплатный лимит исчерпан. Выберите доступную модель внизу чата или повторите запрос после восстановления лимита.',
    CLAUDE_NOT_INSTALLED: 'Подключите Claude Code в общих настройках GPT Studio.',
    DEEPSEEK_KEY_REQUIRED: 'Добавьте API-ключ DeepSeek в настройках провайдеров.',
    OPENROUTER_KEY_REQUIRED: 'Добавьте API-ключ OpenRouter в настройках провайдеров.',
    uiDesign: 'Дизайн GUI', guiStyle: 'Стиль интерфейса игры', autoStyle: 'Автоматически', designPrompt: 'Промпт дизайна', preview3d: 'Смотреть 3D', play: 'Воспроизвести / пауза', clip: 'Анимация', timeline: 'Позиция анимации',
    effort: 'Рассуждение', refresh: 'Обновить', loading: 'Загрузка…', emptyCatalog: 'Список пуст. Попробуйте обновить.',
    connected: 'Подключён', notConnected: 'Не подключён', login: 'Войти', select: 'Выбрать', change: 'Изменить',
    connect: 'Подключить', check: 'Проверить', connections: 'Подключения', appearance: 'Приложение',
    theme: 'Тема', dark: 'Тёмная', light: 'Светлая', system: 'Системная', language: 'Язык',
    animations: 'Анимации', autoTest: 'Автотест в Studio', detail: 'Детализация построек', builderPrompt: 'Строительный промпт',
    history: 'История чатов', openFolder: 'Открыть папку', save: 'Готово', download: 'Скачать',
    connectStudio: 'Подключить Studio', studioWaiting: 'Откройте игру в Studio и включите Assistant → … → Settings → MCP Servers → Enable Studio as MCP server.',
    studioChecking: 'Подключение…', studioConnected: 'Studio подключена', loginBrowser: 'Завершите вход в браузере.',
    notInstalled: 'Не установлен', rename: 'Переименовать', delete: 'Удалить', deleteTitle: 'Удалить чат?',
    deleteBody: 'Чат будет удалён из GPT Studio.', cancel: 'Отмена', chatName: 'Название чата',
    emptyAssets: 'Ресурсов пока нет', assetModel: 'Модель', thinking: 'Думает…', studioWorking: 'Работает в Studio…',
    busy: 'Другая задача ещё выполняется.', removeAttachment: 'Убрать вложение', file: 'Файл', bytes: 'Б', kb: 'КБ', mb: 'МБ', importing: 'Подождите, вложения добавляются…',
    ATTACHMENT_COUNT: 'Не более пяти вложений за сообщение.', ATTACHMENT_IMAGE_SIZE: 'Изображение должно быть не больше 12 МБ.', ATTACHMENT_FILE_SIZE: 'Файл должен быть не больше 512 МБ.', ATTACHMENT_FILE_REQUIRED: 'Выберите файл, а не папку.', ATTACHMENT_INVALID: 'Не удалось прочитать вложение.', ATTACHMENT_INVALID_IMAGE: 'Не удалось прочитать изображение.',
    chatActions: 'Действия с чатом', codeCommand: 'Команда', filesChanged: 'Изменены файлы',
    low: 'Низкое', medium: 'Среднее', high: 'Высокое', xhigh: 'Очень высокое', max: 'Max', ultra: 'Ultra', persistent: 'Непрерывное', none: 'Нет', minimal: 'Минимальное',
    titlePending: 'Новый чат'
  },
  en: {
    minimizeWindow:'Minimize', maximizeWindow:'Maximize', restoreWindow:'Restore', closeWindow:'Close window',
    playShort:'Play video', openShortFolder:'Show video files',
    playtestCleanup:'Playtest cleanup',
    workingPlan:'Working plan',openPlan:'Open plan',planScope:'Coordinate-based plan. Inspect the actual build separately in Studio.',imageUnavailable:'Could not open the saved plan.',
    taskStoppedNotice: 'Task stopped. Changes already applied in Studio are preserved. If a playtest was started, stop it in Studio.',
    workSummary:'Work summary',summaryStreaming:'Updating…',summaryIncomplete:'This summary was not completed.',
    actions: 'Actions', actionErrors: 'Errors', showMoreActions: 'Show more',
    renderSettings: 'Blender renders', renderPreset: 'Style', renderStudio: 'Studio', renderVivid: 'Vivid', renderClean: 'Neutral',
    renderLighting: 'Lighting', renderAuto: 'From style', renderSoft: 'Soft', renderCrisp: 'Crisp', renderRim: 'Rim', renderFlat: 'Even',
    renderOutline: 'Outline', renderHalo: 'Light halo', renderSparkles: 'Sparkles', renderGlow: 'Highlight glow', renderGloss: 'Gloss',
    renderScope: 'For icons and portraits. Exported model materials are preserved.',
    visualReview: 'Visual review',
    newChat: 'New chat', search: 'Search', chats: 'Chats', settings: 'Settings', close: 'Close', menu: 'Menu',
    welcome: 'What will we build?', inspect: 'Explore the game', build: 'Build an environment', model3d: 'Create a model',
    inspectPrompt: 'Explore the open game in Roblox Studio. Explain the scripts and scene. Do not change anything yet.',
    buildPrompt: 'Build an original, highly detailed environment. Inspect the open Roblox Studio scene first.',
    modelPrompt: 'Check Blender availability and help create an original 3D model with a render and Roblox export.',
    placeholder: 'What would you like to do?', attach: 'Add files', send: 'Send', correct: 'Send correction', stop: 'Stop', OTHER_CHAT_RUNNING: 'Another task is running. Send your correction in its chat.', TASK_STOPPED: 'Task stopped. Send your message again to continue.',
    models: 'Assets', model: 'Model', defaultModel: 'Default', recommended: 'Recommended',
    providers: 'Model providers', apiKey: 'API key', saveKey: 'Save key', clearKey: 'Remove key',
    generalSettings: 'General', oneEngine: 'Sign in to either Codex or Claude Code to get started.',
    claudeApiKey: 'Anthropic API key', claudeKeyMode: 'Using an Anthropic API key', claudeUseLogin: 'Use CLI login',
    claudeInstallLogin: 'Install and sign in', claudeChecking: 'Checking connection…', claudeInstalling: 'Installing Claude Code…', claudeTerminal: 'Complete sign-in in the terminal and browser.',
    CLAUDE_WINGET_UNAVAILABLE: 'WinGet is unavailable. Install App Installer from the Microsoft Store and try again.',
    CLAUDE_INSTALL_FAILED: 'WinGet could not install Claude Code. Check your network and try again.',
    CLAUDE_LOGIN_FAILED: 'Claude Code did not complete sign-in. Open the sign-in terminal again.',
    CLAUDE_LOGIN_INCOMPLETE: 'Claude Code did not confirm sign-in. Try connecting again.',
    CLAUDE_MANUAL_INSTALL: 'Automatic setup is available on Windows. Install the official CLI on this system.',
    CLAUDE_MANUAL_LOGIN: 'Run claude auth login in a terminal, then reopen GPT Studio.',
    keySaved: 'Key saved on this computer', keyEnvironment: 'Key from environment', keyMissing: 'Enter an API key',
    claudeAvailable: 'Claude Code detected', claudeAuth: 'Uses the Claude Code login. An API key is optional.',
    claudeSetup: 'Set up Claude Code ↗', openRouterCatalog: 'OpenRouter models ↗',
    openRouterModel: 'Model ID', openRouterVision: 'Model supports images',
    PROVIDER_NEW_CHAT: 'Start a new chat to change provider or third-party model.',
    PROVIDER_TEXT_ONLY: 'This model accepts text only. To inspect images, start a chat with a model that supports them.',
    OPENCODE_LOGIN_FAILED: 'OpenCode sign-in did not complete.',
    OPENCODE_NOT_INSTALLED: 'Install OpenCode CLI and restart GPT Studio.',
    OPENCODE_FREE_LIMIT: 'OpenCode has reached its free usage limit. Choose an available model below the chat or retry after the limit resets.',
    CLAUDE_NOT_INSTALLED: 'Connect Claude Code in GPT Studio’s general settings.',
    DEEPSEEK_KEY_REQUIRED: 'Add your DeepSeek API key in provider settings.',
    OPENROUTER_KEY_REQUIRED: 'Add your OpenRouter API key in provider settings.',
    uiDesign: 'GUI design', guiStyle: 'Game UI style', autoStyle: 'Automatic', designPrompt: 'Design prompt', preview3d: 'View 3D', play: 'Play / pause', clip: 'Animation', timeline: 'Animation position',
    effort: 'Reasoning', refresh: 'Refresh', loading: 'Loading…', emptyCatalog: 'No models found. Try refreshing.',
    connected: 'Connected', notConnected: 'Not connected', login: 'Sign in', select: 'Select', change: 'Change',
    connect: 'Connect', check: 'Check', connections: 'Connections', appearance: 'App',
    theme: 'Theme', dark: 'Dark', light: 'Light', system: 'System', language: 'Language',
    animations: 'Animations', autoTest: 'Auto playtest', detail: 'Detailed builds', builderPrompt: 'Prompt',
    history: 'Chat history', openFolder: 'Open folder', save: 'Done', download: 'Download',
    connectStudio: 'Connect Studio', studioWaiting: 'Open a game in Studio and enable Assistant → … → Settings → MCP Servers → Enable Studio as MCP server.',
    studioChecking: 'Connecting…', studioConnected: 'Studio connected', loginBrowser: 'Finish signing in in your browser.',
    notInstalled: 'Not installed', rename: 'Rename', delete: 'Delete', deleteTitle: 'Delete chat?',
    deleteBody: 'This chat will be deleted from GPT Studio.', cancel: 'Cancel', chatName: 'Chat name',
    emptyAssets: 'No assets yet', assetModel: 'Model', thinking: 'Thinking…', studioWorking: 'Working in Studio…',
    busy: 'Another task is still running.', removeAttachment: 'Remove attachment', file: 'File', bytes: 'B', kb: 'KB', mb: 'MB', importing: 'Attachments are being added…',
    ATTACHMENT_COUNT: 'Up to five attachments per message.', ATTACHMENT_IMAGE_SIZE: 'Images must be under 12 MB.', ATTACHMENT_FILE_SIZE: 'Files must be under 512 MB.', ATTACHMENT_FILE_REQUIRED: 'Select a file, not a folder.', ATTACHMENT_INVALID: 'Could not read the attachment.', ATTACHMENT_INVALID_IMAGE: 'Could not read the image.',
    chatActions: 'Chat actions', codeCommand: 'Command', filesChanged: 'Files changed',
    low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra', persistent: 'Persistent', none: 'None', minimal: 'Minimal',
    titlePending: 'New chat'
  }
};
const notices = {
  STUDIO_MCP_NOT_FOUND: ['Не найден сервер Roblox Studio MCP. Проверьте установку Roblox Studio.', 'The Roblox Studio MCP server could not be found. Check your Roblox Studio installation.'],
  STUDIO_DISCOVERY_FAILED: ['MCP не вернул список открытых проектов Roblox Studio. Повторите проверку.', 'MCP did not return a list of open Roblox Studio places. Try checking again.'],
  setupOpen: ['Первоначальная настройка','Quick setup'],
  setupWelcome: ['Добро пожаловать в GPT Studio','Welcome to GPT Studio'],
  setupIntro: ['Выберите способ подключения модели.','Choose how to connect your model.'],
  setupCodex: ['Войти в Codex через ChatGPT','Sign in to Codex with ChatGPT'],
  setupExisting: ['Продолжить с Codex','Continue with Codex'],
  setupRouter: ['Использовать ключ OpenRouter','Use an OpenRouter API key'],
  setupUseRouter: ['Продолжить с OpenRouter','Continue with OpenRouter'],
  setupRouterIntro: ['Укажите ключ и модель с поддержкой инструментов.','Enter your key and a model ID that supports tool calls.'],
  setupLater: ['Настроить позже','Set up later'],
  setupBack: ['Назад','Back'],
  setupAuthFailed: ['Вход в Codex не завершён. Попробуйте ещё раз.','Codex sign-in didn’t finish. Try again.'],
  setupInvalidModel: ['Укажите ID модели в формате автор/модель.','Enter the model ID in publisher/model format.'],
  logs: ['Журнал диагностики','Diagnostic logs'],
  STUDIO_LOOP: ['Модель трижды запросила один и тот же список Studio. Задача остановлена для экономии запросов. Проверьте активный проект или выберите другую модель.', 'The model requested the same Studio list three times. Stopped to save requests. Check the active place or choose another model.'],
  STUDIO_HANDSHAKE: ['Studio закрыл соединение MCP при запуске. Откройте проект, включите MCP и нажмите «Подключить Studio».', 'Studio closed the MCP connection during startup. Open a place, enable MCP and click Connect Studio.'],
  providerWaiting: ['OpenRouter · 429 · повтор через {seconds} с','OpenRouter · 429 · retry in {seconds}s'],
  OPENROUTER_LIMIT: ['OpenRouter вернул 429. Лимит запросов модели исчерпан. Повторите позже или выберите другую модель в новом чате.', 'OpenRouter returned 429. The model is rate limited. Try later or select a different model in a new chat.'],
  STUDIO_CATALOG_INCOMPLETE: [
    'Studio MCP загрузил неполный список инструментов. Недоступны: {tools}. Откройте нужный проект в Roblox Studio, проверьте подключение MCP и повторите сообщение. Запрос к модели ещё не отправлен.',
    'Studio MCP loaded an incomplete tool list. Unavailable tools: {tools}. Open the intended place in Roblox Studio, check the MCP connection, and retry. No request was sent to the model.'
  ],
  PROVIDER_DISABLED: ['Этот провайдер временно отключён. Для работы откройте новый чат с Codex или OpenRouter.', 'This provider is temporarily unavailable. Start a new chat with Codex or OpenRouter.'],
  AGENT_EXITED: ['Агент завершился с кодом {code}.', 'The agent exited with code {code}.'],
  operationFailed: ['Не удалось выполнить действие.', 'The action could not be completed.'],
  agentFailed: ['Не удалось завершить задачу.', 'The task could not be completed.'],
  providerRequestFailed: ['Провайдер модели отклонил запрос.', 'The model provider rejected the request.'],
  providerAuthFailed: ['Провайдер отклонил авторизацию. Проверьте API-ключ или вход в аккаунт.', 'The provider rejected authentication. Check your API key or sign-in status.'],
  providerQuotaFailed: ['Проверьте баланс и лимиты у провайдера модели.', 'Check your balance and limits with the model provider.'],
  providerRateLimited: ['Провайдер ограничил частоту запросов. Повторите попытку позже.', 'The provider rate-limited this request. Try again later.'],
  providerToolNameFailed: ['Провайдер отклонил слишком длинное имя инструмента. Повторите запрос.', 'The provider rejected an oversized tool name. Retry the request.'],
  providerConnectionFailed: ['Не удалось подключиться к провайдеру модели.', 'Could not connect to the model provider.'],
  openingFailed: ['Не удалось открыть приложение.', 'Could not open the application.'],
  assetMissing: ['Ресурс не найден.', 'Asset not found.'],
  studioLabel: ['Окно Studio', 'Studio window'],
  statusLabel: ['Статус', 'Status'],
  outputPath: ['Файл', 'File'],
  reviewPass: ['Проход проверки', 'Review pass'],
  before: ['До изменений', 'Before changes'],
  after: ['После изменений', 'After changes'],
  review: ['Проверка сцены', 'Scene review'],
  release: ['Проверка экспорта', 'Export review'],
  capturing: ['Снимок экрана', 'Capturing screenshot'],
  captured: ['Снимок получен', 'Screenshot captured'],
  reviewing: ['Проверка идёт', 'Review in progress'],
  completed: ['Завершено', 'Completed'],
  stopped: ['Остановлено', 'Stopped'],
  already_stopped: ['Уже остановлено', 'Already stopped'],
  unavailable: ['Недоступно', 'Unavailable'],
  failed: ['Ошибка', 'Failed'],
  incomplete: ['Не завершено', 'Incomplete'],
  'Codex failed': ['Codex не завершил задачу.', 'Codex could not complete the task.'],
  'Вход уже выполняется': ['Вход уже выполняется.', 'A sign-in is already in progress.'],
  'Сначала установите Codex CLI': ['Установите Codex CLI.', 'Install the Codex CLI.'],
  'Codex CLI is required.': ['Требуется Codex CLI.', 'The Codex CLI is required.'],
  'Codex CLI не найден.': ['Codex CLI не найден.', 'The Codex CLI was not found.'],
  'Roblox Studio MCP не найден. Установите актуальный Roblox Studio.': ['Сервер MCP не найден. Установите актуальную версию Roblox Studio.', 'The MCP server was not found. Install the current version of Roblox Studio.'],
  'Установите Roblox Studio. Официальный MCP-сервер не найден.': ['Установите Roblox Studio. Официальный сервер MCP не найден.', 'Install Roblox Studio. The official MCP server was not found.'],
  'Could not read the Codex MCP configuration': ['Не удалось прочитать настройки MCP Codex.', 'Could not read the Codex MCP configuration.'],
  'Codex returned an invalid MCP configuration': ['Codex вернул некорректные настройки MCP.', 'Codex returned an invalid MCP configuration.'],
  'Stop the task before deleting this chat.': ['Остановите задачу перед удалением чата.', 'Stop the task before deleting this chat.'],
  'Chat not found': ['Чат не найден.', 'Chat not found.'],
  'Title required': ['Введите название чата.', 'Enter a chat title.'],
  'Unknown setting': ['Неизвестная настройка.', 'Unknown setting.'],
  'Invalid setting': ['Недопустимое значение настройки.', 'Invalid setting value.'],
  'Invalid theme': ['Тема недоступна.', 'This theme is unavailable.'],
  'Invalid language': ['Язык недоступен.', 'This language is unavailable.'],
  'Invalid GUI style': ['Стиль интерфейса недоступен.', 'This interface style is unavailable.'],
  'Invalid reasoning effort': ['Уровень рассуждения недоступен.', 'This reasoning level is unavailable.'],
  'Invalid model name': ['Неверное имя модели.', 'Invalid model name.'],
  'Invalid Claude authentication method': ['Способ входа в Claude Code недоступен.', 'This Claude Code authentication method is unavailable.'],
  'Invalid OpenRouter image setting': ['Некорректная настройка изображений OpenRouter.', 'Invalid OpenRouter image setting.'],
  'OpenRouter model ID must be in the publisher/model format.': ['Введите ID модели OpenRouter в формате издатель/модель.', 'Enter the OpenRouter model ID in publisher/model format.'],
  'Unknown provider': ['Неизвестный провайдер.', 'Unknown provider.'],
  'Unknown link': ['Ссылка недоступна.', 'The link is unavailable.'],
  'Invalid API key': ['Некорректный API-ключ.', 'Invalid API key.'],
  'Encrypted system storage is unavailable.': ['Системное хранилище ключей недоступно.', 'Encrypted system storage is unavailable.'],
  'Enter a message (up to 80,000 characters)': ['Введите сообщение длиной до 80 000 символов.', 'Enter a message of up to 80,000 characters.'],
  'Attachment not found': ['Вложение не найдено.', 'Attachment not found.'],
  'No active turn': ['В чате нет активной задачи.', 'There is no active task in this chat.'],
  TURN_NOT_ACTIVE: ['В чате нет активной задачи.', 'There is no active task in this chat.'],
  'Asset not found': ['Ресурс не найден.', 'Asset not found.'],
  'Invalid asset ID': ['Неверный ID ресурса.', 'Invalid asset ID.'],
  'Image is outside the data folder': ['Изображение находится за пределами папки приложения.', 'The image is outside the app’s data directory.'],
  'Asset is outside the data folder': ['Ресурс находится за пределами папки приложения.', 'The asset is outside the app’s data directory.'],
  'Image preview exceeds its limit': ['Предпросмотр изображения превышает допустимый размер.', 'The image preview exceeds its size limit.'],
  'Invalid PNG preview': ['Не удалось прочитать PNG для предпросмотра.', 'Could not read the PNG preview.'],
  '3D preview supports GLB files under 64 MB': ['Предпросмотр 3D поддерживает GLB до 64 МБ.', '3D preview supports GLB files under 64 MB.'],
  'Invalid GLB': ['Не удалось прочитать GLB.', 'Invalid GLB file.'],
  'Invalid GLB manifest': ['Не удалось прочитать структуру GLB.', 'Invalid GLB manifest.'],
  'Use a self-contained GLB without external resources or required extensions': ['Используйте GLB со встроенными ресурсами и без обязательных расширений.', 'Use a self-contained GLB without required extensions.'],
  'External asset requests are disabled': ['Загрузка внешних ресурсов отключена.', 'Loading external assets is disabled.'],
  'Invalid render style': ['Некорректный стиль рендера.', 'Invalid render style.'],
  'Unknown render option': ['Неизвестный параметр рендера.', 'Unknown render option.'],
  'Invalid render preset': ['Некорректный шаблон рендера.', 'Invalid render preset.'],
  'Invalid render lighting': ['Некорректное освещение рендера.', 'Invalid render lighting.'],
  'Invalid render effect': ['Некорректный эффект рендера.', 'Invalid render effect.'],
  'Invalid short video id': ['Неверный ID ролика.', 'Invalid video ID.'],
  'Process timed out': ['Процесс не ответил вовремя.', 'The process timed out.'],
  'Process output too large': ['Размер ответа процесса превысил лимит.', 'The process output exceeded the limit.'],
  'Codex connection is closed': ['Соединение с Codex закрыто.', 'The Codex connection is closed.'],
  'Codex не ответил при загрузке моделей. Повторите попытку.': ['Codex не ответил при загрузке моделей. Повторите попытку.', 'Codex did not respond while loading models. Try again.']
};
let uiLanguage = 'en';
function t(key, args = {}) {
  const phrase = Object.hasOwn(translations[uiLanguage], key) ? translations[uiLanguage][key]
    : Object.hasOwn(notices, key) ? notices[key][uiLanguage === 'en' ? 1 : 0] : key;
  return String(phrase).replace(/\{(\w+)\}/g, (part, name) => args && Object.hasOwn(args, name) ? String(args[name]) : part);
}
function localNotice(note) { return note?.[uiLanguage] || ''; }
function knownMessage(key) { return Object.hasOwn(translations[uiLanguage], key) || Object.hasOwn(notices, key); }
function failureText(error, fallback = 'operationFailed') {
  const text = typeof error === 'string' ? error : error?.message || error?.text || '';
  const withDetail = (heading, detail) => detail ? heading + '\n\n' + detail.trim().slice(0, 750) : heading;
  if (error?.messageKey) return withDetail(t(error.messageKey, error.messageArgs), error.diagnostic);
  if (/Roblox_Studio.*(?:handshak|initialize response)/is.test(text)) return t('STUDIO_HANDSHAKE');
  if (/\b429\b.*too many requests/i.test(text)) return t('providerRateLimited');
  if (knownMessage(text)) return t(text);
  if (Object.values(translations).some(dictionary => dictionary.taskStoppedNotice === text)) return t('taskStoppedNotice');
  const oldCatalog = /^Studio MCP подключён с неполным каталогом\. Недоступны: ([^.]+)\./u.exec(text);
  if (oldCatalog) return withDetail(t('STUDIO_CATALOG_INCOMPLETE', { tools: oldCatalog[1] }), text.split(' Причина: ')[1]);
  const exited = /^(?:Agent exited with code|Агент завершился с кодом|Codex exited with code|Codex завершился с кодом)\s+(-?\d+)/u.exec(text);
  if (exited) return t('AGENT_EXITED', { code: exited[1] });
  if (/MCP timeout:/i.test(text)) return t('studioWaiting');
  if (text.includes('"error"')) {
    const start = text.indexOf('{'), end = text.lastIndexOf('}');
    let payload;
    try { payload = JSON.parse(text.slice(start, end + 1)); } catch {}
    const detail = payload?.error?.message;
    const code = Number(payload?.error?.code);
    if (typeof detail === 'string' && /name.{0,30}(?:at most|maximum|exceeds?).{0,20}64/i.test(detail)) return t('providerToolNameFailed');
    if (code === 401 || code === 403) return t('providerAuthFailed');
    if (code === 402) return t('providerQuotaFailed');
    if (code === 429) return t('providerRateLimited');
    if (code === 502 || detail === 'The connection to the selected provider failed.') return t('providerConnectionFailed');
    return withDetail(t('providerRequestFailed'), typeof detail === 'string' ? detail : '');
  }
  return withDetail(t(fallback), text);
}
function systemMessageText(message) {
  return message.role === 'error' ? failureText(message, 'agentFailed') : message.text;
}
function setLanguage(language) {
  uiLanguage = language === 'ru' ? 'ru' : 'en';
  document.documentElement.lang = uiLanguage;
  document.querySelectorAll('[data-i18n]').forEach(node => { node.textContent = t(node.dataset.i18n); });
  document.querySelectorAll('[data-i18n-title]').forEach(node => { node.title = t(node.dataset.i18nTitle); node.setAttribute('aria-label', node.title); });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(node => { node.placeholder = t(node.dataset.i18nPlaceholder); node.setAttribute('aria-label', node.placeholder); });
  document.querySelectorAll('[data-i18n-label]').forEach(node => node.setAttribute('aria-label', t(node.dataset.i18nLabel)));
}

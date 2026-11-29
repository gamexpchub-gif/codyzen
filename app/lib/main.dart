// CodyZen AI — Android অ্যাপ

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'message_view.dart';
import 'preview_screen.dart';
import 'project.dart';
import 'store.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final store = Store();
  await store.init();
  runApp(CodyZenApp(store: store));
}

const _brand = Color(0xFF7C5CFF);

class CodyZenApp extends StatelessWidget {
  const CodyZenApp({super.key, required this.store});

  final Store store;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'CodyZen AI',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorScheme: ColorScheme.fromSeed(seedColor: _brand)),
      darkTheme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: _brand,
          brightness: Brightness.dark,
        ),
        scaffoldBackgroundColor: const Color(0xFF0D1117),
      ),
      home: ChatScreen(store: store),
    );
  }
}

class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key, required this.store});

  final Store store;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _input = TextEditingController();
  final _scroll = ScrollController();

  late List<Chat> _chats;
  Chat? _current;
  late CodyZenApi _api;
  HealthStatus? _health;
  List<ModelInfo> _models = [];
  String? _selectedModel;
  bool _plansEnabled = false; // পেমেন্ট চালু না হওয়া পর্যন্ত সব ফ্রি
  late String _mode; // নতুন চ্যাটের মোড: chat অথবা code
  bool _busy = false;
  Timer? _healthTimer;

  @override
  void initState() {
    super.initState();
    _chats = widget.store.loadChats();
    _current = _chats.isEmpty ? null : _chats.first;
    _api = CodyZenApi(widget.store.server);
    _selectedModel = widget.store.model;
    _mode = widget.store.mode;
    _input.addListener(() => setState(() {}));
    _refresh();
    _healthTimer = Timer.periodic(
      const Duration(seconds: 30),
      (_) => _refresh(),
    );
  }

  @override
  void dispose() {
    _healthTimer?.cancel();
    _api.stop();
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    await Future.wait([_checkHealth(), _loadModels()]);
  }

  Future<void> _checkHealth() async {
    final h = await _api.health();
    if (mounted) setState(() => _health = h);
  }

  Future<void> _loadModels() async {
    final list = await _api.models();
    if (!mounted || list == null) return;
    setState(() {
      _models = list.models;
      _plansEnabled = list.plansEnabled;
      final chosen = _models.where((m) => m.id == _selectedModel).firstOrNull;
      if (chosen == null || chosen.status == 'off') {
        _selectedModel = list.defaultId;
      }
    });
  }

  /// এখন যে মোড দেখা যাচ্ছে: খোলা চ্যাটের মোড, নইলে বেছে রাখা মোড
  String get _activeMode => _current?.mode ?? _mode;

  void _setMode(String mode) {
    setState(() {
      _mode = mode;
      // অন্য মোডের চ্যাটে থাকলে, নতুন মোডে নতুন চ্যাট শুরু
      if (_current != null && _current!.mode != mode) _current = null;
    });
    widget.store.setMode(mode);
  }

  ModelInfo? get _currentModel =>
      _models.where((m) => m.id == _selectedModel).firstOrNull;

  void _scrollDown() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
    });
  }

  Future<void> _send([String? preset]) async {
    final text = (preset ?? _input.text).trim();
    if (text.isEmpty || _busy) return;
    _input.clear();

    var chat = _current;
    if (chat == null) {
      chat = Chat(
        id: DateTime.now().microsecondsSinceEpoch.toString(),
        title: text.length > 40 ? text.substring(0, 40) : text,
        mode: _mode,
      );
      _chats.insert(0, chat);
    }
    chat.messages.add(ChatMessage(role: 'user', content: text));
    final history = List<ChatMessage>.of(chat.messages);
    final reply = ChatMessage(role: 'assistant', content: '');
    chat.messages.add(reply);

    setState(() {
      _current = chat;
      _busy = true;
    });
    _scrollDown();

    try {
      final stream = _api.chat(
        history,
        model: _selectedModel,
        mode: chat.mode,
        onModel: (name) => setState(() => reply.model = name),
      );
      await for (final delta in stream) {
        if (!mounted) return;
        setState(() => reply.content += delta);
        _scrollDown();
      }
    } on CodyZenException catch (e) {
      if (reply.content.isEmpty) {
        reply.content = '⚠️ ${e.message}';
        reply.error = true;
      } else {
        reply.content += '\n\n⚠️ ${e.message}';
      }
    } finally {
      if (reply.content.isEmpty) {
        reply.content = '(থামানো হয়েছে)';
        reply.error = true;
      }
      await widget.store.saveChats(_chats);
      if (mounted) setState(() => _busy = false);
    }
  }

  void _stop() => _api.stop();

  Future<void> _deleteChat(Chat c) async {
    setState(() {
      _chats.remove(c);
      if (_current == c) _current = _chats.isEmpty ? null : _chats.first;
    });
    await widget.store.saveChats(_chats);
  }

  Future<void> _openSettings() async {
    final ctrl = TextEditingController(text: widget.store.server);
    final url = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('সার্ভারের ঠিকানা'),
        content: TextField(
          controller: ctrl,
          keyboardType: TextInputType.url,
          autocorrect: false,
          decoration: const InputDecoration(
            hintText: 'https://your-domain.com',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('বাতিল'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, ctrl.text),
            child: const Text('সেভ'),
          ),
        ],
      ),
    );
    ctrl.dispose();
    if (url == null || url.trim().isEmpty) return;
    await widget.store.setServer(url);
    _api.stop();
    setState(() {
      _api = CodyZenApi(widget.store.server);
      _health = null;
      _models = [];
    });
    _refresh();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final messages = _current?.messages ?? [];

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: Align(
          alignment: Alignment.centerLeft,
          child: SegmentedButton<String>(
            showSelectedIcon: false,
            style: SegmentedButton.styleFrom(
              visualDensity: VisualDensity.compact,
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              padding: const EdgeInsets.symmetric(horizontal: 6),
            ),
            segments: const [
              ButtonSegment(
                value: 'chat',
                icon: Icon(Icons.chat_bubble_outline, size: 16),
                label: Text('Chat'),
              ),
              ButtonSegment(
                value: 'code',
                icon: Icon(Icons.code, size: 16),
                label: Text('Code'),
              ),
            ],
            selected: {_activeMode},
            onSelectionChanged: _busy ? null : (s) => _setMode(s.first),
          ),
        ),
        actions: [
          _buildModelPicker(scheme),
          IconButton(
            tooltip: 'নতুন চ্যাট',
            icon: const Icon(Icons.add_comment_outlined),
            onPressed: _busy ? null : () => setState(() => _current = null),
          ),
        ],
      ),
      drawer: _buildDrawer(scheme),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: messages.isEmpty
                  ? _Welcome(mode: _activeMode, onPick: _send)
                  : ListView.builder(
                      controller: _scroll,
                      padding: const EdgeInsets.all(16),
                      itemCount: messages.length,
                      itemBuilder: (_, i) {
                        final streaming = _busy && i == messages.length - 1;
                        final view = MessageView(
                          message: messages[i],
                          streaming: streaming,
                        );
                        final m = messages[i];
                        final showProject =
                            _current?.mode == 'code' &&
                            m.role == 'assistant' &&
                            !m.error &&
                            !streaming &&
                            parseFiles(m.content).isNotEmpty;
                        if (!showProject) return view;
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            view,
                            _ProjectCard(
                              files: mergeFiles(messages.take(i + 1)),
                              title: _current!.title,
                            ),
                            const SizedBox(height: 16),
                          ],
                        );
                      },
                    ),
            ),
            _buildComposer(scheme),
          ],
        ),
      ),
    );
  }

  Widget _buildModelPicker(ColorScheme scheme) {
    final current = _currentModel;
    return PopupMenuButton<String>(
      tooltip: 'মডেল বেছে নিন',
      enabled: _models.isNotEmpty && !_busy,
      onOpened: _loadModels,
      initialValue: _selectedModel,
      onSelected: (id) {
        setState(() => _selectedModel = id);
        widget.store.setModel(id);
      },
      itemBuilder: (_) => [
        for (final m in _models)
          PopupMenuItem<String>(
            value: m.id,
            enabled: m.status != 'off',
            child: SizedBox(
              width: 260,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Text(
                        m.name,
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                      const SizedBox(width: 6),
                      if (_plansEnabled) _TierBadge(tier: m.tier),
                      const Spacer(),
                      if (m.id == _selectedModel)
                        Icon(Icons.check, size: 18, color: scheme.primary)
                      else if (m.status != 'ready')
                        Text(
                          m.detail,
                          style: TextStyle(
                            fontSize: 11,
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 2),
                  Text(
                    m.tagline,
                    style: TextStyle(
                      fontSize: 12,
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ),
            ),
          ),
      ],
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              current?.shortName ?? 'CodyZen',
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            const Icon(Icons.arrow_drop_down),
          ],
        ),
      ),
    );
  }

  Widget _buildComposer(ColorScheme scheme) {
    final canSend = _input.text.trim().isNotEmpty;
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 4, 12, 12),
      child: Container(
        decoration: BoxDecoration(
          color: scheme.surfaceContainerHigh,
          borderRadius: BorderRadius.circular(24),
        ),
        padding: const EdgeInsets.only(left: 16, right: 6),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Expanded(
              child: TextField(
                controller: _input,
                minLines: 1,
                maxLines: 6,
                textInputAction: TextInputAction.newline,
                decoration: InputDecoration(
                  hintText: _activeMode == 'code'
                      ? 'কী বানাতে চান? বিস্তারিত বলুন…'
                      : 'CodyZen-কে জিজ্ঞেস করুন…',
                  border: InputBorder.none,
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: _busy
                  ? IconButton.filled(
                      tooltip: 'থামান',
                      style: IconButton.styleFrom(
                        backgroundColor: scheme.error,
                      ),
                      icon: const Icon(Icons.stop),
                      onPressed: _stop,
                    )
                  : IconButton.filled(
                      tooltip: 'পাঠান',
                      icon: const Icon(Icons.arrow_upward),
                      onPressed: canSend ? _send : null,
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildDrawer(ColorScheme scheme) {
    final h = _health;
    final statusColor = switch (h?.status) {
      'ok' => Colors.green,
      'loading' => Colors.orange,
      'error' => scheme.error,
      _ => Colors.grey,
    };
    final statusText = h == null
        ? 'সংযোগ হচ্ছে…'
        : (h.status == 'ok' ? 'অনলাইন · ${h.model}' : h.detail);

    return Drawer(
      child: SafeArea(
        child: Column(
          children: [
            ListTile(
              leading: Image.asset('assets/icon.png', width: 32, height: 32),
              title: const Text(
                'CodyZen AI',
                style: TextStyle(fontWeight: FontWeight.bold, fontSize: 18),
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: _busy
                      ? null
                      : () {
                          setState(() => _current = null);
                          Navigator.pop(context);
                        },
                  icon: const Icon(Icons.add),
                  label: const Text('নতুন চ্যাট'),
                ),
              ),
            ),
            const SizedBox(height: 8),
            Expanded(
              child: ListView(
                children: [
                  for (final c in _chats)
                    ListTile(
                      dense: true,
                      selected: c == _current,
                      leading: Icon(
                        c.mode == 'code'
                            ? Icons.code
                            : Icons.chat_bubble_outline,
                        size: 18,
                      ),
                      minLeadingWidth: 20,
                      title: Text(
                        c.title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      onTap: _busy
                          ? null
                          : () {
                              setState(() => _current = c);
                              Navigator.pop(context);
                              _scrollDown();
                            },
                      trailing: IconButton(
                        tooltip: 'মুছুন',
                        icon: const Icon(Icons.delete_outline, size: 20),
                        onPressed: _busy ? null : () => _deleteChat(c),
                      ),
                    ),
                ],
              ),
            ),
            const Divider(height: 1),
            ListTile(
              leading: Icon(Icons.circle, size: 12, color: statusColor),
              title: Text(statusText, style: const TextStyle(fontSize: 13)),
              onTap: _refresh,
            ),
            ListTile(
              leading: const Icon(Icons.settings_outlined),
              title: const Text('সার্ভারের ঠিকানা'),
              subtitle: Text(
                widget.store.server,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              onTap: _openSettings,
            ),
          ],
        ),
      ),
    );
  }
}

class _TierBadge extends StatelessWidget {
  const _TierBadge({required this.tier});

  final String tier;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final (label, color) = switch (tier) {
      'max' => ('Max', scheme.primary),
      'pro' => ('Pro', scheme.tertiary),
      _ => ('Free', scheme.onSurfaceVariant),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6),
      decoration: BoxDecoration(
        border: Border.all(color: color),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 10,
          fontWeight: FontWeight.w600,
          color: color,
        ),
      ),
    );
  }
}

class _ProjectCard extends StatelessWidget {
  const _ProjectCard({required this.files, required this.title});

  final Map<String, String> files;
  final String title;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final paths = files.keys.toList()..sort();
    final preview = buildPreview(files);
    const shown = 8;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        border: Border.all(color: scheme.outlineVariant),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '📁 প্রজেক্ট · ${files.length}টা ফাইল',
            style: const TextStyle(fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 6),
          for (final p in paths.take(shown))
            Text(
              p,
              style: TextStyle(
                fontFamily: 'monospace',
                fontSize: 12,
                color: scheme.onSurfaceVariant,
              ),
            ),
          if (paths.length > shown)
            Text(
              '… আরও ${paths.length - shown}টা',
              style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
            ),
          if (preview != null) ...[
            const SizedBox(height: 10),
            FilledButton.icon(
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute<void>(
                  builder: (_) => PreviewScreen(html: preview, title: title),
                ),
              ),
              icon: const Icon(Icons.play_arrow),
              label: const Text('প্রজেক্ট চালাও'),
            ),
          ],
        ],
      ),
    );
  }
}

class _Welcome extends StatelessWidget {
  const _Welcome({required this.mode, required this.onPick});

  final String mode;
  final void Function(String) onPick;

  static const _chatIdeas = [
    'Python-এ loop কী? সহজ করে উদাহরণ দিয়ে বোঝাও',
    'HTML দিয়ে একটা Snake game বানাও',
    "TypeError: 'NoneType' object is not subscriptable — মানে কী?",
  ];

  static const _codeIdeas = [
    'HTML, CSS, JavaScript দিয়ে একটা Todo app বানাও, localStorage-এ সেভ হবে',
    'Flask দিয়ে login system সহ একটা blog বানাও',
    'Node.js আর Express দিয়ে একটা REST API বানাও, products-এর CRUD সহ',
  ];

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final code = mode == 'code';
    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        const SizedBox(height: 32),
        Center(child: Image.asset('assets/icon.png', width: 72, height: 72)),
        const SizedBox(height: 16),
        Text(
          code ? 'CodyZen Code' : 'আমি CodyZen AI',
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 24, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 8),
        Text(
          code
              ? 'পুরো প্রজেক্ট বানান — প্ল্যান, সব ফাইল আর README সহ। সাথে সাথে চালিয়ে দেখুন।'
              : 'গল্প করুন, কোডিং শিখুন, ছোট গেম বানিয়ে সাথে সাথে খেলুন — বাংলা, English যে ভাষায় খুশি।',
          textAlign: TextAlign.center,
          style: TextStyle(color: scheme.onSurfaceVariant),
        ),
        const SizedBox(height: 24),
        for (final idea in code ? _codeIdeas : _chatIdeas)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: OutlinedButton(
              style: OutlinedButton.styleFrom(
                alignment: Alignment.centerLeft,
                padding: const EdgeInsets.all(14),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
              onPressed: () => onPick(idea),
              child: Text(idea),
            ),
          ),
      ],
    );
  }
}

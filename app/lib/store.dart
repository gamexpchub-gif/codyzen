// চ্যাট আর সেটিংস ফোনেই সেভ থাকে (shared_preferences)।

import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';

/// বিল্ডের সময় দেওয়া যায়:  flutter build apk --dart-define=CODYZEN_SERVER=https://your-domain.com
const defaultServer = String.fromEnvironment(
  'CODYZEN_SERVER',
  defaultValue: 'http://10.0.2.2:8000',
);

class Chat {
  Chat({required this.id, required this.title, List<ChatMessage>? messages})
    : messages = messages ?? [];

  final String id;
  String title;
  final List<ChatMessage> messages;

  Map<String, dynamic> toJson() => {
    'id': id,
    'title': title,
    'messages': messages.map((m) => m.toJson()).toList(),
  };

  factory Chat.fromJson(Map<String, dynamic> j) => Chat(
    id: j['id'] as String,
    title: j['title'] as String,
    messages: (j['messages'] as List)
        .map((m) => ChatMessage.fromJson(m as Map<String, dynamic>))
        .toList(),
  );
}

class Store {
  static const _chatsKey = 'codyzen.chats.v1';
  static const _serverKey = 'codyzen.server';
  static const _modelKey = 'codyzen.model';

  late SharedPreferences _prefs;

  Future<void> init() async => _prefs = await SharedPreferences.getInstance();

  String get server => _prefs.getString(_serverKey) ?? defaultServer;
  Future<void> setServer(String url) =>
      _prefs.setString(_serverKey, url.trim());

  String? get model => _prefs.getString(_modelKey);
  Future<void> setModel(String id) => _prefs.setString(_modelKey, id);

  List<Chat> loadChats() {
    final raw = _prefs.getString(_chatsKey);
    if (raw == null) return [];
    try {
      return (jsonDecode(raw) as List)
          .map((c) => Chat.fromJson(c as Map<String, dynamic>))
          .toList();
    } catch (_) {
      return [];
    }
  }

  Future<void> saveChats(List<Chat> chats) => _prefs.setString(
    _chatsKey,
    jsonEncode(chats.take(100).map((c) => c.toJson()).toList()),
  );
}

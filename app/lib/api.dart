// CodyZen সার্ভারের সাথে কথা বলা।
// সার্ভার উত্তর দেয় NDJSON আকারে — প্রতি লাইনে একটা JSON:
//   {"delta": "উত্তরের টুকরো"}   {"done": true}   {"error": "কী সমস্যা"}

import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

class ChatMessage {
  ChatMessage({required this.role, required this.content, this.error = false});

  final String role; // "user" অথবা "assistant"
  String content;
  bool error;

  Map<String, dynamic> toJson() => {'role': role, 'content': content, 'error': error};

  factory ChatMessage.fromJson(Map<String, dynamic> j) => ChatMessage(
        role: j['role'] as String,
        content: j['content'] as String,
        error: j['error'] as bool? ?? false,
      );
}

class HealthStatus {
  HealthStatus(this.status, this.detail, this.model);

  final String status; // ok / loading / error
  final String detail;
  final String model;
}

class CodyZenApi {
  CodyZenApi(this.baseUrl);

  final String baseUrl;
  http.Client? _client;

  Uri _uri(String path) => Uri.parse('${baseUrl.replaceAll(RegExp(r'/+$'), '')}$path');

  Future<HealthStatus> health() async {
    try {
      final r = await http.get(_uri('/api/health')).timeout(const Duration(seconds: 8));
      final j = jsonDecode(utf8.decode(r.bodyBytes)) as Map<String, dynamic>;
      return HealthStatus(j['status'] as String, j['detail'] as String? ?? '', j['model'] as String? ?? '');
    } catch (_) {
      return HealthStatus('error', 'সার্ভারে সংযোগ নেই', '');
    }
  }

  /// উত্তর একটু একটু করে (stream) আসে।
  Stream<String> chat(List<ChatMessage> history) async* {
    _client = http.Client();
    try {
      final req = http.Request('POST', _uri('/api/chat'))
        ..headers['Content-Type'] = 'application/json'
        ..body = jsonEncode({
          'messages': history
              .where((m) => !m.error)
              .map((m) => {'role': m.role, 'content': m.content})
              .toList(),
        });

      final res = await _client!.send(req);
      if (res.statusCode != 200) {
        final body = await res.stream.bytesToString();
        String detail;
        try {
          detail = (jsonDecode(body) as Map<String, dynamic>)['detail'].toString();
        } catch (_) {
          detail = 'সার্ভার সমস্যা (${res.statusCode})';
        }
        throw CodyZenException(detail);
      }

      final lines = res.stream.transform(utf8.decoder).transform(const LineSplitter());
      await for (final line in lines) {
        if (line.trim().isEmpty) continue;
        final ev = jsonDecode(line) as Map<String, dynamic>;
        if (ev['error'] != null) throw CodyZenException(ev['error'].toString());
        if (ev['delta'] != null) yield ev['delta'] as String;
        if (ev['done'] == true) break;
      }
    } on CodyZenException {
      rethrow;
    } on http.ClientException catch (e) {
      // stop() চাপলে connection বন্ধ হয় — সেটা error না
      if (_client == null) return;
      throw CodyZenException('সার্ভারে সংযোগ হচ্ছে না: ${e.message}');
    } finally {
      _client?.close();
      _client = null;
    }
  }

  /// চলমান উত্তর থামানো।
  void stop() {
    final c = _client;
    _client = null;
    c?.close();
  }
}

class CodyZenException implements Exception {
  CodyZenException(this.message);

  final String message;

  @override
  String toString() => message;
}

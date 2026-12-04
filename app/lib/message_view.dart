// একটা মেসেজ দেখানো: সাধারণ লেখা আর ``` কোড ব্লক আলাদা করে।
// কোড ব্লকে কপি বাটন, ফাইলের নাম, আর HTML হলে "▶ চালাও" বাটন।

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'preview_screen.dart';
import 'project.dart';
import 'theme.dart';

class MessageView extends StatelessWidget {
  const MessageView({super.key, required this.message, this.streaming = false});

  final ChatMessage message;
  final bool streaming;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;

    if (message.role == 'user') {
      return Align(
        alignment: Alignment.centerRight,
        child: Container(
          constraints: BoxConstraints(
            maxWidth: MediaQuery.sizeOf(context).width * 0.85,
          ),
          margin: const EdgeInsets.only(bottom: 16, left: 40),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(
            gradient: context.cz.accentGrad,
            borderRadius: const BorderRadius.only(
              topLeft: Radius.circular(18),
              topRight: Radius.circular(18),
              bottomLeft: Radius.circular(18),
              bottomRight: Radius.circular(4),
            ),
          ),
          child: SelectableText(
            message.content,
            style: const TextStyle(color: Colors.white, height: 1.5),
          ),
        ),
      );
    }

    final text = message.content.isEmpty && streaming ? '▋' : message.content;
    return Padding(
      padding: const EdgeInsets.only(bottom: 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (message.model != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Text(
                message.model!,
                style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
              ),
            ),
          ..._parts(text).map((p) {
            if (p.isCode) return _CodeBlock(code: p.text, lang: p.lang);
            return Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: SelectableText(
                p.text,
                style: TextStyle(
                  height: 1.6,
                  color: message.error ? scheme.error : scheme.onSurface,
                ),
              ),
            );
          }),
        ],
      ),
    );
  }
}

class _Part {
  _Part(this.text, {this.isCode = false, this.lang = ''});

  final String text;
  final bool isCode;
  final String lang;
}

/// ``` দিয়ে ভাগ করা: জোড় অংশ সাধারণ লেখা, বিজোড় অংশ কোড।
List<_Part> _parts(String content) {
  final out = <_Part>[];
  final pieces = content.split('```');
  for (var i = 0; i < pieces.length; i++) {
    final piece = pieces[i];
    if (i.isOdd) {
      final nl = piece.indexOf('\n');
      final lang = nl == -1
          ? ''
          : piece.substring(0, nl).trim(); // পুরো info string
      final code = nl == -1 ? piece : piece.substring(nl + 1);
      out.add(
        _Part(code.replaceAll(RegExp(r'\n$'), ''), isCode: true, lang: lang),
      );
    } else if (piece.trim().isNotEmpty) {
      // **bold** আর `code` চিহ্নগুলো সরিয়ে পড়তে সহজ করা
      final clean = piece
          .trim()
          .replaceAll('**', '')
          .replaceAllMapped(RegExp(r'`([^`\n]+)`'), (m) => m[1]!);
      out.add(_Part(clean));
    }
  }
  return out;
}

class _CodeBlock extends StatelessWidget {
  const _CodeBlock({required this.code, required this.lang});

  final String code;
  final String lang; // ``` এর পরের পুরো লাইন, যেমন "python filename=main.py"

  @override
  Widget build(BuildContext context) {
    final file = infoToFile(lang);
    final language = lang.split(RegExp(r'\s+')).first;
    final runnable = isRunnableHtml(language, file, code);
    const muted = Color(0xFF8B95A7);
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      decoration: BoxDecoration(
        color: context.cz.codeBg,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.only(left: 12),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    file ?? (language.isEmpty ? 'code' : language),
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: file != null ? const Color(0xFFC8CFDC) : muted,
                      fontSize: 12,
                      fontFamily: file != null ? 'monospace' : null,
                    ),
                  ),
                ),
                if (runnable)
                  TextButton.icon(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) =>
                            PreviewScreen(html: code, title: file ?? 'HTML'),
                      ),
                    ),
                    icon: const Icon(
                      Icons.play_arrow,
                      size: 16,
                      color: Color(0xFF4ADE80),
                    ),
                    label: const Text(
                      'চালাও',
                      style: TextStyle(color: Color(0xFF4ADE80), fontSize: 12),
                    ),
                  ),
                TextButton.icon(
                  onPressed: () {
                    Clipboard.setData(ClipboardData(text: code));
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text('কোড কপি হয়েছে'),
                        duration: Duration(seconds: 1),
                      ),
                    );
                  },
                  icon: const Icon(
                    Icons.copy,
                    size: 14,
                    color: Color(0xFF8B95A7),
                  ),
                  label: const Text(
                    'কপি',
                    style: TextStyle(color: Color(0xFF8B95A7), fontSize: 12),
                  ),
                ),
              ],
            ),
          ),
          const Divider(height: 1, color: Color(0xFF1C2330)),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.all(12),
            child: SelectableText(
              code,
              style: const TextStyle(
                fontFamily: 'monospace',
                fontSize: 13,
                color: Color(0xFFE6E9F0),
                height: 1.5,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

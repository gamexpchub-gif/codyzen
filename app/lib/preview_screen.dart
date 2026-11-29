// HTML (ছোট গেম বা প্রজেক্ট) অ্যাপের ভেতরেই চালিয়ে দেখা।
// WebView-এ অ্যাপের সাথে কোনো যোগাযোগের পথ (JavaScript channel) রাখা হয়নি,
// তাই চালানো কোড অ্যাপের চ্যাট বা ডেটা ছুঁতে পারে না।

import 'package:material_ui/material_ui.dart';
import 'package:webview_flutter/webview_flutter.dart';

class PreviewScreen extends StatefulWidget {
  const PreviewScreen({super.key, required this.html, required this.title});

  final String html;
  final String title;

  @override
  State<PreviewScreen> createState() => _PreviewScreenState();
}

class _PreviewScreenState extends State<PreviewScreen> {
  late final WebViewController _controller;

  @override
  void initState() {
    super.initState();
    _controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(Colors.white)
      ..setNavigationDelegate(
        // ভেতরের কোড অন্য কোনো ওয়েবসাইটে নিয়ে যেতে পারবে না
        NavigationDelegate(
          onNavigationRequest: (req) =>
              req.url.startsWith('about:') || req.url.startsWith('data:')
              ? NavigationDecision.navigate
              : NavigationDecision.prevent,
        ),
      )
      ..loadHtmlString(widget.html);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text('▶ ${widget.title}', overflow: TextOverflow.ellipsis),
        actions: [
          IconButton(
            tooltip: 'আবার চালাও',
            icon: const Icon(Icons.refresh),
            onPressed: () => _controller.loadHtmlString(widget.html),
          ),
        ],
      ),
      body: WebViewWidget(controller: _controller),
    );
  }
}

import 'package:codyzen_app/main.dart';
import 'package:codyzen_app/store.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('ফোনের মাপে স্ক্রিন ঠিকমতো আঁকা হয়, Code মোডে বদলানো যায়', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390 * 3, 780 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);

    SharedPreferences.setMockInitialValues({});
    final store = Store();
    await store.init();

    await tester.pumpWidget(CodyZenApp(store: store));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('আমি CodyZen AI'), findsOneWidget);

    await tester.tap(find.text('Code'));
    await tester.pump();
    expect(find.text('CodyZen Code'), findsOneWidget);
    expect(store.mode, 'code');

    // স্ক্রিন সরিয়ে ফেলা, যাতে timer বন্ধ হয়
    await tester.pumpWidget(const SizedBox());
  });
}

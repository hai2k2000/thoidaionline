import 'dart:async';

import 'package:speech_to_text/speech_to_text.dart';

/// Nói thay gõ cho Trợ lý AI trong app. WebView Android không có
/// webkitSpeechRecognition dùng được, nên trang gọi sang đây qua
/// JavaScript handler `tdSpeechStart` / `tdSpeechStop`.
class SpeechBridge {
  SpeechBridge({SpeechToText? speech}) : _speech = speech ?? SpeechToText();

  final SpeechToText _speech;
  bool _ready = false;
  Completer<Map<String, Object?>>? _session;
  String _text = '';

  bool get listening => _session != null;

  Future<bool> _init() async {
    if (_ready) return true;
    _ready = await _speech.initialize(
      onError: (error) {
        if (error.permanent) _finish(error: _errorCode(error.errorMsg));
      },
      onStatus: (status) {
        if (status == SpeechToText.doneStatus || status == SpeechToText.notListeningStatus) {
          // Kết quả cuối đã tới qua onResult; đợi một nhịp rồi trả về.
          Future<void>.delayed(const Duration(milliseconds: 300), () => _finish());
        }
      },
    );
    return _ready;
  }

  static String _errorCode(String message) {
    if (message.contains('permission') || message.contains('insufficient')) return 'not-allowed';
    if (message.contains('no_match') || message.contains('speech_timeout')) return 'no-speech';
    if (message.contains('network')) return 'network';
    return 'failed';
  }

  void _finish({String? error}) {
    final session = _session;
    if (session == null || session.isCompleted) return;
    _session = null;
    session.complete({'text': _text.trim(), 'error': _text.trim().isEmpty ? error : null});
  }

  /// Nghe tiếng Việt tới khi người dùng ngừng nói (hoặc bấm dừng).
  /// onPartial nhận chữ tạm để trang hiện dần vào ô nhập.
  Future<Map<String, Object?>> start(void Function(String text) onPartial) async {
    if (_session != null) return {'text': '', 'error': 'busy'};
    bool ok;
    try { ok = await _init(); } catch (_) { ok = false; }
    if (!ok) return {'text': '', 'error': 'not-allowed'};
    final session = _session = Completer<Map<String, Object?>>();
    _text = '';
    try {
      final locales = await _speech.locales();
      final vietnamese = locales.where((locale) => locale.localeId.toLowerCase().replaceAll('-', '_').startsWith('vi')).toList();
      await _speech.listen(
        onResult: (result) {
          _text = result.recognizedWords;
          onPartial(_text);
          if (result.finalResult) _finish();
        },
        listenOptions: SpeechListenOptions(
          localeId: vietnamese.isNotEmpty ? vietnamese.first.localeId : 'vi_VN',
          listenFor: const Duration(seconds: 60),
          pauseFor: const Duration(seconds: 4),
          partialResults: true,
          cancelOnError: true,
          listenMode: ListenMode.dictation,
        ),
      );
    } catch (_) {
      _finish(error: 'failed');
    }
    return session.future.timeout(const Duration(seconds: 70), onTimeout: () {
      unawaited(_speech.stop());
      _session = null;
      return {'text': _text.trim(), 'error': null};
    });
  }

  Future<void> stop() async {
    if (_session == null) return;
    await _speech.stop();
    Future<void>.delayed(const Duration(milliseconds: 800), () => _finish());
  }

  Future<void> cancel() async {
    await _speech.cancel();
    _finish();
  }
}

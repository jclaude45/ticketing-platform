import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Tab shown by the home shell, by its id below (not its position: « Lieux » only shows once the
/// places are open). A screen can open another tab (« Voir mes billets » after a payment).
final homeTabProvider = StateProvider<int>((_) => 0);

class HomeTab {
  HomeTab._();
  static const home = 0;
  static const search = 1;
  static const tickets = 2;
  static const profile = 3;
  static const places = 4;
}

/// « Lieux » is built the first time it is opened: the phone's position is asked then, not at launch
final placesTabOpenedProvider = StateProvider<bool>((_) => false);

#pragma once
// MinGW lacks the Windows SDK EventToken.h used by WebView2.h.
typedef struct EventRegistrationToken { INT64 value; } EventRegistrationToken;

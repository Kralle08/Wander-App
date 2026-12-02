-- Längere Abstimmungstexte (Einleitung mit Absätzen, Antworten mit Vor-/Nachteilen)
alter table polls drop constraint polls_question_check;
alter table polls add constraint polls_question_check check (length(question) between 3 and 600);
alter table poll_options drop constraint poll_options_label_check;
alter table poll_options add constraint poll_options_label_check check (length(label) between 1 and 240);

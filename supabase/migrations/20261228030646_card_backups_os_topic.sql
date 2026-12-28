-- One-off backup taken before rebuilding the CSC 101 "Operating Systems and Concurrency" cards.
create schema if not exists card_backups;
revoke all on schema card_backups from anon, authenticated;
create table card_backups.cards_20261228 as
  select * from public.lesson_cards where topic_id in (select topic_id from public.lesson_cards where title='Processes and Threads' and level='subtopic');
create table card_backups.reviews_20261228 as
  select * from public.lesson_card_reviews where card_id in (select id from card_backups.cards_20261228);
create table card_backups.quiz_20261228 as
  select * from public.quiz_questions where card_id in (select id from card_backups.cards_20261228);

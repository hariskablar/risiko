-- 0004: usklađuje oblasti i susjede u bazi sa src/lib/map.ts. NE briše igre; može se pokretati više puta.
-- Generisano skriptom scripts/gen-map-sql.ts. Pokreni u Supabase → SQL Editor kad server javlja
-- „Teritorije nisu susjedne.” za teritorije koje su na mapi susjedne.
begin;
insert into public.map_regions (id, name, bonus) values
  (0, 'Sjeverna Amerika', 5),
  (1, 'Južna Amerika', 2),
  (2, 'Evropa', 5),
  (3, 'Afrika', 3),
  (4, 'Azija', 7),
  (5, 'Okeanija', 2)
on conflict (id) do update set name = excluded.name, bonus = excluded.bonus;
insert into public.map_territories (id, region, name, neighbors) values
  (0, 0, 'Aljaska', '{1,3,29}'),
  (1, 0, 'Sjeverozapadna teritorija', '{0,2,3,4}'),
  (2, 0, 'Grenland', '{1,4,5,13}'),
  (3, 0, 'Alberta', '{0,1,4,6}'),
  (4, 0, 'Ontario', '{1,2,3,5,6,7}'),
  (5, 0, 'Kvebek', '{2,4,7}'),
  (6, 0, 'Zapadne SAD', '{3,4,7,8}'),
  (7, 0, 'Istočne SAD', '{4,5,6,8}'),
  (8, 0, 'Srednja Amerika', '{6,7,9}'),
  (9, 1, 'Venecuela', '{8,10,11}'),
  (10, 1, 'Peru', '{9,11,12}'),
  (11, 1, 'Brazil', '{9,10,12,20}'),
  (12, 1, 'Argentina', '{10,11}'),
  (13, 2, 'Island', '{2,14,15}'),
  (14, 2, 'Velika Britanija', '{13,15,16,17}'),
  (15, 2, 'Skandinavija', '{13,14,16,19}'),
  (16, 2, 'Sjeverna Evropa', '{14,15,17,18,19}'),
  (17, 2, 'Zapadna Evropa', '{14,16,18,20}'),
  (18, 2, 'Južna Evropa', '{16,17,19,20,21,34}'),
  (19, 2, 'Ukrajina', '{15,16,18,26,33,34}'),
  (20, 3, 'Sjeverna Afrika', '{11,17,18,21,22,23}'),
  (21, 3, 'Egipat', '{18,20,22,34}'),
  (22, 3, 'Istočna Afrika', '{20,21,23,24,25,34}'),
  (23, 3, 'Kongo', '{20,22,24}'),
  (24, 3, 'Južna Afrika', '{22,23,25}'),
  (25, 3, 'Madagaskar', '{22,24}'),
  (26, 4, 'Ural', '{19,27,33,36}'),
  (27, 4, 'Sibir', '{26,28,30,31,36}'),
  (28, 4, 'Jakutsk', '{27,29,30}'),
  (29, 4, 'Kamčatka', '{0,28,30,32}'),
  (30, 4, 'Irkutsk', '{27,28,29,31}'),
  (31, 4, 'Mongolija', '{27,30,32,36}'),
  (32, 4, 'Japan', '{29,31}'),
  (33, 4, 'Afganistan', '{19,26,34,35,36}'),
  (34, 4, 'Bliski istok', '{18,19,21,22,33,35}'),
  (35, 4, 'Indija', '{33,34,36,37}'),
  (36, 4, 'Kina', '{26,27,31,33,35,37}'),
  (37, 4, 'Sijam', '{35,36,38}'),
  (38, 5, 'Indonezija', '{37,39,40}'),
  (39, 5, 'Nova Gvineja', '{38,40,41}'),
  (40, 5, 'Zapadna Australija', '{38,39,41}'),
  (41, 5, 'Istočna Australija', '{39,40}')
on conflict (id) do update set region = excluded.region, name = excluded.name, neighbors = excluded.neighbors;
commit;

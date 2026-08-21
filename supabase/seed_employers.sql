-- Target firm list. Deliberately NO deadlines: every window date must come
-- from the firm's own careers page, verified by you. Nothing here is invented.
-- Run after schema.sql.

insert into employers (name, name_normalized, city, state, is_target, tier, notes) values
  ('McKinsey & Company',        'MCKINSEY  COMPANY',        'Boston','MA', true,'mbb',      'Healthcare & Life Sciences practice'),
  ('Boston Consulting Group',   'BOSTON CONSULTING GROUP',  'Boston','MA', true,'mbb',      'HQ city; large health practice'),
  ('Bain & Company',            'BAIN  COMPANY',            'Boston','MA', true,'mbb',      'HQ; dual application windows historically'),
  ('L.E.K. Consulting',         'LEK CONSULTING',           'Boston','MA', true,'boutique', 'Life sciences heavy'),
  ('ZS Associates',             'ZS ASSOCIATES',            'Boston','MA', true,'boutique', 'Pharma commercial analytics'),
  ('IQVIA',                     'IQVIA',                    'Boston','MA', true,'boutique', 'Consulting arm hires MS candidates'),
  ('Putnam Associates',         'PUTNAM ASSOCIATES',        'Boston','MA', true,'boutique', 'Pure life sciences strategy'),
  ('Trinity Life Sciences',     'TRINITY LIFE SCIENCES',    'Waltham','MA',true,'boutique', NULL),
  ('ClearView Healthcare Partners','CLEARVIEW HEALTHCARE PARTNERS','Boston','MA',true,'boutique',NULL),
  ('Health Advances',           'HEALTH ADVANCES',          'Newton','MA', true,'boutique', NULL),
  ('Back Bay Life Science Advisors','BACK BAY LIFE SCIENCE ADVISORS','Boston','MA',true,'boutique','Small; strategy + banking'),
  ('Clarion Healthcare',        'CLARION HEALTHCARE',       'Boston','MA', true,'boutique', 'Life sciences strategy'),
  ('Simon-Kucher',              'SIMONKUCHER',              'Boston','MA', true,'boutique', 'Pricing; strong pharma practice'),
  ('Analysis Group',            'ANALYSIS GROUP',           'Boston','MA', true,'boutique', 'Economic consulting, big health practice'),
  ('Charles River Associates',  'CHARLES RIVER ASSOCIATES', 'Boston','MA', true,'boutique', 'Life sciences practice'),
  ('The Bridgespan Group',      'THE BRIDGESPAN GROUP',     'Boston','MA', true,'boutique', 'Nonprofit/social impact health'),
  ('The Chartis Group',         'THE CHARTIS GROUP',        'Chicago','IL',true,'boutique', 'Provider strategy'),
  ('Huron Consulting Group',    'HURON CONSULTING GROUP',   'Chicago','IL',true,'boutique', 'Healthcare provider ops'),
  ('Guidehouse',                'GUIDEHOUSE',               'Boston','MA', true,'boutique', 'CAUTION: campus postings have excluded F-1/J-1'),
  ('EY-Parthenon',              'EYPARTHENON',              'Boston','MA', true,'big4',     'Strategy arm of EY'),
  ('Deloitte',                  'DELOITTE',                 'Boston','MA', true,'big4',     'Life Sciences & Health Care practice'),
  ('Accenture',                 'ACCENTURE',                'Boston','MA', true,'big4',     'Health practice'),
  ('PwC',                       'PWC',                      'Boston','MA', true,'big4',     'Health Industries Advisory'),
  ('KPMG',                      'KPMG',                     'Boston','MA', true,'big4',     'Healthcare & Life Sciences'),
  ('Oliver Wyman',              'OLIVER WYMAN',             'Boston','MA', true,'boutique', 'Health & Life Sciences'),
  ('Kearney',                   'KEARNEY',                  'Chicago','IL',true,'boutique', NULL),
  ('Veeva Systems',             'VEEVA SYSTEMS',            'Boston','MA', true,'industry', 'Associate Business Consultant programme'),
  ('Optum',                     'OPTUM',                    'Boston','MA', true,'industry', 'UnitedHealth advisory arm'),
  ('Johns Hopkins University',  'JOHNS HOPKINS UNIVERSITY', 'Baltimore','MD', true,'industry', 'Cap-exempt; your own institution'),
  ('Mass General Brigham',      'MASS GENERAL BRIGHAM',     'Boston','MA', true,'industry', 'Cap-exempt; provider strategy roles')
on conflict (name_normalized) do nothing;

-- Cap-exempt flags for the two above that qualify
update employers set cap_exempt = true
where name_normalized in ('JOHNS HOPKINS UNIVERSITY','MASS GENERAL BRIGHAM');

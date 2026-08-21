-- Contacts imported from Connection_Tracking_Sheet.xlsx (Sheet2), 45 rows.
-- REPLACE the email below with the address you signed in with, then Run.

insert into contacts (owner_id, name, organization, role_title, category, warmth, status, purpose)
select u.id, v.name, v.organization, v.role_title, v.category, v.warmth, v.status, v.purpose
from auth.users u
cross join (values
  ('Ashok Kumar Kanaparthi', 'Johns Hopkins Carey', 'Career Coach / Advisor', 'career_services', 'strong', 'Strong Connection', 'Resume Review, Career Guidance | priority 5'),
  ('Charlotte Dequina', 'Johns Hopkins Graduate Consulting Club', 'Marketing Director', 'club', 'strong', 'Active', 'Consulting Club, Career Resources | priority 5'),
  ('Brandy Rodgers', 'Johns Hopkins Carey', 'Career Development', 'career_services', 'warm', 'Active', 'Career Guidance | priority 5'),
  ('Kshitij Rai', 'Johns Hopkins Carey', 'MSM Alumnus', 'alumni', 'strong', 'Meeting Completed', 'Career Advice | priority 5'),
  ('Anika Mistry', 'JHGCC', 'President', 'club', 'warm', 'Replied', 'Case Competitions, Club | priority 5'),
  ('Wendy Crowley', 'Pava Center', 'Experiential Learning (Verify)', 'faculty', 'cold', 'Awaiting Reply', 'Consulting Projects | priority 5'),
  ('Paul Davidson', 'Pava Center', 'Executive Director (Verify)', 'faculty', 'cold', 'Awaiting Reply', 'Pava Center Opportunities | priority 5'),
  ('John Boafo', 'Johns Hopkins Carey', 'Professor (Verify)', 'faculty', 'cold', 'Awaiting Reply', 'Professor Guidance | priority 5'),
  ('Kadamb Gupta', 'Johns Hopkins Carey', 'MSM Student/Alumnus', 'alumni', 'warm', 'Strong Connection', 'Career Guidance | priority 5'),
  ('Anchal Purbey', 'Johns Hopkins Carey', 'MSM Student', 'student', 'warm', 'Active', 'Healthcare Consulting | priority 5'),
  ('Warnika Sinha', 'Johns Hopkins Carey', 'MSM Alumna', 'alumni', 'warm', 'Replied', 'Career Guidance | priority 4'),
  ('Arun Asok', 'Johns Hopkins Carey', 'MSM Alumnus', 'alumni', 'warm', 'Replied', 'Career Guidance | priority 4'),
  ('Stephen Oyebode', 'Johns Hopkins Carey', 'Graduate Student/Alumnus', 'alumni', 'warm', 'Replied', 'Career Guidance | priority 4'),
  ('Mohammed Bo Khamseen', 'Johns Hopkins Carey', 'Graduate Student/Alumnus', 'alumni', 'cold', 'Awaiting Reply', 'Career Guidance | priority 4'),
  ('Shreyans Singhvi', 'Johns Hopkins Carey', 'MSM Alumnus', 'alumni', 'cold', 'Awaiting Reply', 'Career Guidance | priority 4'),
  ('Maanasi Marathe', 'Johns Hopkins Carey', 'MSM Alumna', 'alumni', 'cold', 'Awaiting Reply', 'Career Guidance | priority 4'),
  ('Aden Huang', 'Johns Hopkins Carey', 'Professor (Verify)', 'faculty', 'cold', 'Awaiting Reply', 'Professor Guidance | priority 4'),
  ('Fiona Chou', 'Johns Hopkins Carey', 'Professor (Verify)', 'faculty', 'cold', 'Awaiting Reply', 'Professor Guidance | priority 4'),
  ('Efua Odurah Maclean', 'Johns Hopkins Carey', 'Professor (Verify)', 'faculty', 'cold', 'Awaiting Reply', 'Professor Guidance | priority 4'),
  ('Srikanth Peddireddy', 'Verify', 'Professor / Professional', 'professional', 'cold', 'Awaiting Reply', 'Career Guidance | priority 4'),
  ('Isi Ayewoh', 'Johns Hopkins Carey', 'Enrollment Management', 'admissions', 'warm', 'Active', 'Enrollment & Admission | priority 4'),
  ('Adina Mencer', 'Johns Hopkins Carey', 'Staff (Verify)', 'career_services', 'cold', 'Awaiting Reply', 'Career Guidance | priority 4'),
  ('Annie Butt', 'Consulting Club', 'Executive Member', 'club', 'cold', 'Awaiting Reply', 'Club Involvement | priority 4'),
  ('Alexander Jean-Luc Tinana', 'GHBA', 'Executive Member', 'club', 'cold', 'Awaiting Reply', 'Healthcare Volunteering | priority 4'),
  ('Hemalatha Muralikrishnan', 'Verify', 'Professional', 'professional', 'cold', 'Awaiting Reply', 'Career Guidance | priority 4'),
  ('Aishwarya Magesh', 'Verify', 'Professional', 'professional', 'cold', 'Awaiting Reply', 'Career Guidance | priority 4'),
  ('Vijay Menon', 'Verify', 'Professional', 'professional', 'cold', 'Awaiting Reply', 'Career Guidance | priority 4'),
  ('Flynn Harne', 'Pava Center', 'Program Staff (Verify)', 'faculty', 'cold', 'Awaiting Reply', 'Pava Center Opportunities | priority 4'),
  ('Estella Cui', 'Johns Hopkins Carey', 'MSM Student', 'student', 'warm', 'Replied', 'Swimming Club, Networking | priority 3'),
  ('Noah Kim', 'Johns Hopkins Carey', 'Graduate Student', 'student', 'cold', 'Awaiting Reply', 'Career Guidance | priority 3'),
  ('Joy Ogunlana', 'Johns Hopkins Carey', 'Graduate Student', 'student', 'cold', 'Awaiting Reply', 'Career Guidance | priority 3'),
  ('Rutvi Shah', 'Johns Hopkins', 'Graduate Student', 'student', 'cold', 'Awaiting Reply', 'Networking | priority 3'),
  ('Bailey Johnson', 'Johns Hopkins Carey', 'Graduate Student', 'student', 'cold', 'Awaiting Reply', 'Career Guidance | priority 3'),
  ('Laura Watson', 'Johns Hopkins Carey', 'Staff (Verify)', 'faculty', 'cold', 'Awaiting Reply', 'Academic Guidance | priority 3'),
  ('Cassandra Enzler', 'Johns Hopkins Carey', 'Graduate Student/Alumna', 'alumni', 'warm', 'Active Conversation', 'Career Guidance | priority 3'),
  ('Chloe Nguyen', 'Johns Hopkins Carey', 'Academic Coordinator (Verify)', 'admissions', 'warm', 'Resolved', 'Course Registration | priority 3'),
  ('Cesar Medina', 'GHBA', 'Executive Member', 'club', 'cold', 'Awaiting Reply', 'Healthcare Volunteering | priority 3'),
  ('Kathryn Lee', 'GHBA', 'Executive Member', 'club', 'cold', 'Awaiting Reply', 'Healthcare Volunteering | priority 3'),
  ('Pratik Nishat', 'Studio EY (Verify)', 'Professional', 'professional', 'cold', 'Awaiting Reply', 'Follow-up | priority 3'),
  ('T. Vijayakumar', 'PRN Omega (Verify)', 'Professional', 'professional', 'cold', 'Awaiting Reply', 'Career Guidance | priority 3'),
  ('Dan Gelo', 'Verify', 'Professional', 'professional', 'cold', 'Awaiting Reply', 'Career Guidance | priority 3'),
  ('Connected Success Team', 'Connected Success Team', 'Community Team', 'organization', 'cold', 'Connected', 'Networking Community | priority 3'),
  ('JHU Handshake Support Team', 'Johns Hopkins', 'Handshake Support', 'organization', 'cold', 'Resolved', 'Platform Support | priority 3'),
  ('Office of International Student Services', 'Johns Hopkins University', 'International Student Services', 'organization', 'cold', 'Information Received', 'Immigration & Onboarding | priority 3'),
  ('PAKT For You Foundation', 'PAKT For You Foundation', 'NGO', 'organization', 'cold', 'Awaiting Reply', 'Partnership / Volunteering | priority 3')
) as v(name, organization, role_title, category, warmth, status, purpose)
where u.email = 'REPLACE_WITH_YOUR_EMAIL';

import { Course } from '../models/Institute.js';
import { readConfig } from '../config/env.js';
import { connectDatabase, disconnectDatabase } from '../config/database.js';

// Copy the original website programs only into an empty catalog.
try {
  await connectDatabase(readConfig().mongoUri);
  if (await Course.countDocuments()) {
    console.log('Courses already exist; no records changed.');
  } else {
    await Course.insertMany([
      { name: 'School Preparation', eligibility: 'Class 6th to 10th', description: 'Strong school foundation with NCERT clarity, regular revision, and test practice.' },
      { name: 'JEE Preparation', eligibility: 'Class 11th to 12th', description: 'Complete preparation for JEE Main and Advanced with concept-based problem solving.' },
      { name: 'NEET Preparation', eligibility: 'Class 11th to 12th', description: 'Focused medical entrance preparation with Biology, Physics, and Chemistry support.' },
      { name: 'Foundation Course', eligibility: 'Class 6th to 10th', description: 'Early preparation for competitive exams, olympiads, and advanced school concepts.' },
    ]);
    console.log('Original website programs saved to the shared course catalog.');
  }
} catch {
  console.error('Could not initialize courses. Check backend configuration and MongoDB.');
  process.exitCode = 1;
} finally { await disconnectDatabase(); }

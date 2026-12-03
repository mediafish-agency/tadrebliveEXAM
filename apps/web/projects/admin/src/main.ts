import { bootstrapApplication } from '@angular/platform-browser';
import { Admin } from './app/app';
import { appConfig } from './app/app.config';

bootstrapApplication(Admin, appConfig).catch((err) => console.error(err));

import { env, workspace, type Disposable } from 'vscode';
import { ConfigKeys, ConfigSection } from './constants';

class ConfigImpl {
  get<T>(key: string, defaultValue: T): T {
    return workspace.getConfiguration(ConfigSection).get<T>(key, defaultValue);
  }

  getLocale(): string {
    return env.language || 'en';
  }

  onDidChange(listener: (keys: readonly string[]) => void): Disposable {
    return workspace.onDidChangeConfiguration(event => {
      if (!event.affectsConfiguration(ConfigSection)) return;
      const changed = Object.values(ConfigKeys).filter(key => event.affectsConfiguration(`${ConfigSection}.${key}`));
      listener(changed);
    });
  }
}

export const Config = new ConfigImpl();

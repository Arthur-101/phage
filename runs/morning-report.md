# Night Shift Morning Report — shift-2026-12-19T11:17:03.927Z

## 1. Executive Summary

- Shift: `shift-2026-12-19T11:17:03.927Z`
- Target repo: `E:\Codes\Phage\targets\cron-parser`
- Runtime: 6h 16m (2026-12-19T11:17:03.928Z -> 2026-12-19T17:33:17.103Z)
- Mutation score: 89.67% -> 95.38% (+5.71 pts)
- Mutants killed: 99 · skipped: 28 · remaining: 42
- Spend: 26574823 tokens · $0.0000 · budget $10.0000

## 2. Ready-to-Review Branches & Killed Mutants

### `nightshift/src-crondate` (18 killed)

Review with: `git diff nightshift/src-crondate`

- `src/CronDate.ts:64` EqualityOperator — `tz !== this.#date.zoneName` -> `tz === this.#date.zoneName` (attempts 1, commit d4edb56a8dfcfc3f1c2cec9e967de19cd8c23a8a)
- `src/CronDate.ts:64` BlockStatement — `{
      this.#date = this.#date.setZone(tz);
    }` -> `{}` (attempts 1, commit fb77258ff2e0856ad348e76df4f183754f323ed1)
- `src/CronDate.ts:76` ConditionalExpression — `year % 100 !== 0` -> `true` (attempts 1, commit 5eb771dd85445b99ee77e76b1a3ca4366416e582)
- `src/CronDate.ts:76` ArithmeticOperator — `year % 100` -> `year * 100` (attempts 1, commit b9ce5c40141054d76c9828bb715a1a6eea0ebc5f)
- `src/CronDate.ts:76` ConditionalExpression — `year % 400 === 0` -> `false` (attempts 1, commit 4219fa6e06684fa8a9cab18a9decf7044f335191)
- `src/CronDate.ts:76` ArithmeticOperator — `year % 400` -> `year * 400` (attempts 1, commit 23f599d569b79101ddfc0e3c28f1526655165e6b)
- `src/CronDate.ts:368` EqualityOperator — `shift <= 0` -> `shift < 0` (attempts 2, commit ae83fb43d79f083f09014d9ed04e451ee4beb418)
- `src/CronDate.ts:500` ConditionalExpression — `this.#date[unit] !== value` -> `true` (attempts 1, commit 32477ca9f86baa60382dc22eb49ed66d97e56618)
- `src/CronDate.ts:611` ConditionalExpression — `month === 2` -> `false` (attempts 1, commit 21f78d3b895f4becba2e2b2e5c2872b82792d79b)
- `src/CronDate.ts:613` ArithmeticOperator — `DAYS_IN_MONTH[month - 1] - (CronDate.#isLeapYear(this.#date.year) ? 0 : 1)` -> `DAYS_IN_MONTH[month - 1] + (CronDate.#isLeapYear(this.#date.year) ? 0 : 1)` (attempts 1, commit 1e2151008565eff682d6721dc1177e0b174d2686)
- `src/CronDate.ts:613` ArithmeticOperator — `month - 1` -> `month + 1` (attempts 1, commit 6209df0a47eb52b5434746cacc29140e0d829074)
- `src/CronDate.ts:615` ArithmeticOperator — `month - 1` -> `month + 1` (attempts 1, commit 3f0c5b8e8237ca657e02d7aee21bcae0dfa3b5db)
- `src/CronDate.ts:635` ConditionalExpression — `hoursLength !== 24` -> `true` (attempts 1, commit 41f371e8a4e2868ff9c902e3acc6846c4b3a8008)
- `src/CronDate.ts:635` ConditionalExpression — `this.getHours() > 0` -> `true` (attempts 1, commit bfa33d8ec20a934a929605a538e7993f825cac70)
- `src/CronDate.ts:635` EqualityOperator — `this.getHours() > 0` -> `this.getHours() >= 0` (attempts 1, commit 25f0c5d0366c3a667eb5df3e5d6c0e88c0c4d1c6)
- `src/CronDate.ts:652` LogicalOperator — `op === DateMathOp.Add && this.getUTCOffset() > previousOffset` -> `op === DateMathOp.Add || this.getUTCOffset() > previousOffset` (attempts 1, commit fe6a91f62aaaf633476860cbf676805cc0737ea2)
- `src/CronDate.ts:652` EqualityOperator — `this.getUTCOffset() > previousOffset` -> `this.getUTCOffset() >= previousOffset` (attempts 1, commit 078ca05df94edeb0cc000f298ce40d0c069cf3e3)
- `src/CronDate.ts:653` ConditionalExpression — `hoursLength !== 24` -> `true` (attempts 1, commit 62bf31815d43317680f9f9a35f44de625dcae9a3)

### `nightshift/src-cronexpressionparser` (22 killed)

Review with: `git diff nightshift/src-cronexpressionparser`

- `src/CronExpressionParser.ts:165` ObjectLiteral — `{ rawValue: rawFields.second }` -> `{}` (attempts 2, commit 255385bae6fbb75c61905ed57d8900771014e5ee)
- `src/CronExpressionParser.ts:169` ObjectLiteral — `{ rawValue: rawFields.month }` -> `{}` (attempts 1, commit 31910dd114d77b1ad2e51e4047483ad43a3d36de)
- `src/CronExpressionParser.ts:187` EqualityOperator — `expression.length > MAX_EXPRESSION_LENGTH` -> `expression.length >= MAX_EXPRESSION_LENGTH` (attempts 1, commit 82be3c031565a7134ac9bd991ae56397274fd5fe)
- `src/CronExpressionParser.ts:190` MethodExpression — `expression.trim()` -> `expression` (attempts 1, commit 9fece5f37b3b5e8b450545097d6ab7b01efceca4)
- `src/CronExpressionParser.ts:197` StringLiteral — `'*'` -> `""` (attempts 2, commit c173a665b24b558258e3c388cd403a7262ea70b3)
- `src/CronExpressionParser.ts:198` ConditionalExpression — `atoms.length < defaults.length` -> `true` (attempts 1, commit e065178e3f9d6c7fb345d11c3abe8b7d486224c7)
- `src/CronExpressionParser.ts:198` EqualityOperator — `atoms.length < defaults.length` -> `atoms.length <= defaults.length` (attempts 1, commit 9ab9654a051e6432a1dcc6aa5bdc00d77d9fd060)
- `src/CronExpressionParser.ts:225` ConditionalExpression — `field === CronUnit.Month || field === CronUnit.DayOfWeek` -> `true` (attempts 1, commit b3f96a5a89a9f7003ad56e162eba74b10130796d)
- `src/CronExpressionParser.ts:302` AssignmentOperator — `count += Math.ceil((range.max - range.min + 1) / stepNum)` -> `count -= Math.ceil((range.max - range.min + 1) / stepNum)` (attempts 1, commit c32d138bef93047d92ac87c5ba0fb3eee142a074)
- `src/CronExpressionParser.ts:303` CallExpression — `CronExpressionParser.#assertMaxFieldValues(field, count);` -> `;` (attempts 2, commit 138143cf4657bf0ef3abf0cbb7c9ed7629a5ca97)
- `src/CronExpressionParser.ts:323` AssignmentOperator — `count += Math.ceil((constraints.max - constraints.min + 1) / stepNum)` -> `count -= Math.ceil((constraints.max - constraints.min + 1) / stepNum)` (attempts 1, commit 1c1b8366c79695312a56bc3956d8ac6825ad7a5d)
- `src/CronExpressionParser.ts:324` CallExpression — `CronExpressionParser.#assertMaxFieldValues(field, count);` -> `;` (attempts 1, commit 08c127850a2b5f6f1a934796259133500cef0f19)
- `src/CronExpressionParser.ts:376` ConditionalExpression — `max > constraints.max` -> `false` (attempts 1, commit 89a83410b3a143f7308bf2185f821162e56e0d7b)
- `src/CronExpressionParser.ts:376` EqualityOperator — `max > constraints.max` -> `max >= constraints.max` (attempts 1, commit 20e047c610e99515be70cdfb69030aadc887a188)
- `src/CronExpressionParser.ts:384` EqualityOperator — `rangeMin > rangeMax` -> `rangeMin >= rangeMax` (attempts 1, commit 2df5dea0f0b681c7fd1b90ef94135e432cb457ab)
- `src/CronExpressionParser.ts:414` EqualityOperator — `step > max - min + 1` -> `step >= max - min + 1` (attempts 1, commit e780173604403068b1ddd044ee65d06ac09ca7c1)
- `src/CronExpressionParser.ts:414` ArithmeticOperator — `max - min + 1` -> `max - min - 1` (attempts 1, commit 1104b0ff677ea63ea62fa4ed3e2a81679f121bfd)
- `src/CronExpressionParser.ts:414` ArithmeticOperator — `max - min` -> `max + min` (attempts 1, commit 48b55e18d72feb0fa28abfb71fb7663fe18f09f7)
- `src/CronExpressionParser.ts:422` EqualityOperator — `i <= max` -> `i < max` (attempts 1, commit dd02bdf647862e5f473ecfff8aadc5ffadb3ef6f)
- `src/CronExpressionParser.ts:442` EqualityOperator — `count > MAX_FIELD_VALUES` -> `count >= MAX_FIELD_VALUES` (attempts 1, commit 8ba3b4ed9098b7b05e388fad0992eff2f6f9b658)
- `src/CronExpressionParser.ts:464` ConditionalExpression — `v >= constraints.min` -> `true` (attempts 1, commit e802178fa16949b267e6f35daedf61c67f6b2ee9)
- `src/CronExpressionParser.ts:552` ArithmeticOperator — `max - min` -> `max + min` (attempts 1, commit 3cccefa8d9b4219c0e9f0ec185b46e22281b60fd)

### `nightshift/src-cronfieldcollection` (25 killed)

Review with: `git diff nightshift/src-cronfieldcollection`

- `src/CronFieldCollection.ts:236` ConditionalExpression — `input.length === 0` -> `false` (attempts 1, commit 2f4e0916e72d6a437c01f5c8ec50fcca83d09379)
- `src/CronFieldCollection.ts:236` BlockStatement — `{
      return [];
    }` -> `{}` (attempts 1, commit 83f283266bb8bc72ca305048fca0addf79193582)
- `src/CronFieldCollection.ts:252` LogicalOperator — `arr[i - 1] || current.start` -> `arr[i - 1] && current.start` (attempts 1, commit b2b9534aa6fc4c0174acab5019616038dafda5dd)
- `src/CronFieldCollection.ts:258` ConditionalExpression — `item === 'L' || item === 'W'` -> `false` (attempts 1, commit 051e4572082c227210c4f92b63b42e81185a6f56)
- `src/CronFieldCollection.ts:258` LogicalOperator — `item === 'L' || item === 'W'` -> `item === 'L' && item === 'W'` (attempts 1, commit 6a9b8618528af10598abc203a9038d15017e6a9e)
- `src/CronFieldCollection.ts:258` ConditionalExpression — `item === 'L'` -> `false` (attempts 1, commit c36ae53dd2745b5c81415772f5b344bc7b65826a)
- `src/CronFieldCollection.ts:258` StringLiteral — `'L'` -> `""` (attempts 1, commit bd9259bcc648cc21dd0337ba6b5448b4017c8e9f)
- `src/CronFieldCollection.ts:258` ConditionalExpression — `item === 'W'` -> `false` (attempts 1, commit 7e95e9c5b4ae1623dd8e8486c9c9f12740fa14b4)
- `src/CronFieldCollection.ts:258` StringLiteral — `'W'` -> `""` (attempts 1, commit 23ebbf67b3f06409568b2a62a62badc95ca75717)
- `src/CronFieldCollection.ts:258` BlockStatement — `{
        output.push(current);
        output.push({ start: item, count: 1 });
        current = undefined;
        return;
      }` -> `{}` (attempts 1, commit d1fdeac1f5ae0a8a137d59b2dbf311f812305dfb)
- `src/CronFieldCollection.ts:267` ConditionalExpression — `nextItem !== undefined` -> `true` (attempts 1, commit ce292abd50878c91e0f54d277f9cb69679b41ea5)
- `src/CronFieldCollection.ts:296` LogicalOperator — `current.end ?? /* istanbul ignore next - see above */ prevItem` -> `current.end && /* istanbul ignore next - see above */prevItem` (attempts 1, commit 31b387afc1a07de73e392642d11fdd3938240df8)
- `src/CronFieldCollection.ts:325` ConditionalExpression — `!step` -> `false` (attempts 1, commit 710baa4c2433d8a3c5d9e845369b7bb5fb3ea5cc)
- `src/CronFieldCollection.ts:325` BlockStatement — `{
      return null;
    }` -> `{}` (attempts 1, commit c2e6a69a2d67c82c337d695418801151a4d4ad51)
- `src/CronFieldCollection.ts:329` ConditionalExpression — `field instanceof CronDayOfMonth || field instanceof CronDayOfWeek` -> `true` (attempts 1, commit fece2017c4eb837c552e05f66e439b290638fc9d)
- `src/CronFieldCollection.ts:335` ConditionalExpression — `step !== 1` -> `true` (attempts 2, commit a2d414e88bf90e18a95986c2ae65a03bb3f82217)
- `src/CronFieldCollection.ts:355` ConditionalExpression — `!step` -> `false` (attempts 1, commit 0c6371965d035d8cec55cbe6c52f4e600fd72d45)
- `src/CronFieldCollection.ts:355` BlockStatement — `{
      throw new Error('Unexpected range step');
    }` -> `{}` (attempts 1, commit 5d59d9ff909aad4b6c12ce5ee76e62dbb1a2a32a)
- `src/CronFieldCollection.ts:359` ConditionalExpression — `!range.end` -> `false` (attempts 1, commit 7e32dd9652d67bb2d2a5cc3c311e2650ba79c552)
- `src/CronFieldCollection.ts:359` BlockStatement — `{
      throw new Error('Unexpected range end');
    }` -> `{}` (attempts 1, commit c4daa713c2acbd338c7a6ef99e86c1614d4ac7bf)
- `src/CronFieldCollection.ts:365` ConditionalExpression — `typeof range.start !== 'number'` -> `false` (attempts 1, commit 29e2ba2a38c0175cee5b43b0c358badbd46f9a65)
- `src/CronFieldCollection.ts:365` BlockStatement — `{
          throw new Error('Unexpected range start');
        }` -> `{}` (attempts 1, commit c15f7a69a7bc602c45fb6f5b84f5241a817202d4)
- `src/CronFieldCollection.ts:371` ConditionalExpression — `typeof range.start !== 'number'` -> `false` (attempts 1, commit 56db630f50e63d5dc3f1d0f1856f50520d6db68a)
- `src/CronFieldCollection.ts:371` BlockStatement — `{
        throw new Error('Unexpected range start');
      }` -> `{}` (attempts 1, commit e1c2dbac8eb4cd89b8db3bd711099af180408bd3)
- `src/CronFieldCollection.ts:398` ArithmeticOperator — `this.#month.values[0] - 1` -> `this.#month.values[0] + 1` (attempts 1, commit 6f05ee21b83762c2a8444f3d65133b1e84710a49)

### `nightshift/src-fields-crondayofmonth` (1 killed)

Review with: `git diff nightshift/src-fields-crondayofmonth`

- `src/fields/CronDayOfMonth.ts:28` ConditionalExpression — `typeof value !== 'number'` -> `false` (attempts 2, commit 3a89eb4757faccbda7db3e1d4279a3887d545131)

### `nightshift/src-fields-crondayofweek` (5 killed)

Review with: `git diff nightshift/src-fields-crondayofweek`

- `src/fields/CronDayOfWeek.ts:27` Regex — `/^[0-7]?L$/` -> `/^[0-7]?L/` (attempts 1, commit c5941e81eda398a0f448bd6d54e29eb2c839069f)
- `src/fields/CronDayOfWeek.ts:31` Regex — `/^(?:[?,*\dLH#/-]|H\(\d+-\d+\))+$/` -> `/^(?:[?,*\dLH#/-]|H\(\d-\d+\))+$/` (attempts 1, commit 7afcaaa594a81f7a149ba92c45012247b4807e1f)
- `src/fields/CronDayOfWeek.ts:31` Regex — `/^(?:[?,*\dLH#/-]|H\(\d+-\d+\))+$/` -> `/^(?:[?,*\dLH#/-]|H\(\D+-\d+\))+$/` (attempts 1, commit db51c99ecef0828609c1da8df3d7372a7cdc0cd0)
- `src/fields/CronDayOfWeek.ts:31` Regex — `/^(?:[?,*\dLH#/-]|H\(\d+-\d+\))+$/` -> `/^(?:[?,*\dLH#/-]|H\(\d+-\d\))+$/` (attempts 1, commit 6de68222636de8a577e9fd0b8ab6689e95457af3)
- `src/fields/CronDayOfWeek.ts:31` Regex — `/^(?:[?,*\dLH#/-]|H\(\d+-\d+\))+$/` -> `/^(?:[?,*\dLH#/-]|H\(\d+-\D+\))+$/` (attempts 1, commit 9ca7dee75f701b60aab44a44dfa03e91d1745852)

### `nightshift/src-fields-cronfield` (28 killed)

Review with: `git diff nightshift/src-fields-cronfield`

- `src/fields/CronField.ts:33` BooleanLiteral — `false` -> `true` (attempts 1, commit 004c2f8fd3843d08ebc5e3024501e46de251e441)
- `src/fields/CronField.ts:34` BooleanLiteral — `false` -> `true` (attempts 2, commit e8f95bfbc0a91c5a66192b1f05dced3f52b971fb)
- `src/fields/CronField.ts:36` BooleanLiteral — `false` -> `true` (attempts 1, commit 15007244cd317c162f74d3fa58b674a66a3d59ab)
- `src/fields/CronField.ts:37` ArrayDeclaration — `[]` -> `["Stryker was here"]` (attempts 1, commit 9f8fdef2e506efb571b53a47f9c523759a6f66c2)
- `src/fields/CronField.ts:39` ObjectLiteral — `{ rawValue: '' }` -> `{}` (attempts 1, commit 5124150c1fc328043ee6b35ae896a95548186960)
- `src/fields/CronField.ts:39` StringLiteral — `''` -> `"Stryker was here!"` (attempts 2, commit dd518b39ff8b631f38c8e268f4602c19d4e875ff)
- `src/fields/CronField.ts:62` ArrayDeclaration — `[]` -> `["Stryker was here"]` (attempts 1, commit b72c1ef6267bed8838ded586599c8922f64b52b2)
- `src/fields/CronField.ts:95` ObjectLiteral — `{ rawValue: '' }` -> `{}` (attempts 1, commit 05d0f73a393791992a1c29798024edfaea553a60)
- `src/fields/CronField.ts:106` StringLiteral — `''` -> `"Stryker was here!"` (attempts 1, commit cba216498bad60023fd7356ba856471dd3e2ec42)
- `src/fields/CronField.ts:111` StringLiteral — `'?'` -> `""` (attempts 1, commit 67684bfa228bfafa27c195479e26fac6c2abfadf)
- `src/fields/CronField.ts:181` ConditionalExpression — `typeof b === 'number'` -> `true` (attempts 1, commit 4511e8f8fa583912e9a89322d3b703c8453e75f3)
- `src/fields/CronField.ts:182` ConditionalExpression — `aIsNumber && bIsNumber` -> `true` (attempts 1, commit 1cf0f5f503692bfa2a5fbfaf12c28f27657d30b4)
- `src/fields/CronField.ts:182` LogicalOperator — `aIsNumber && bIsNumber` -> `aIsNumber || bIsNumber` (attempts 1, commit 2acb3f72bd766c375a814abbf42c85b3c196559e)
- `src/fields/CronField.ts:183` ConditionalExpression — `!aIsNumber && !bIsNumber` -> `true` (attempts 1, commit 7bf78c1d90acf8a85bd24f88d28c42a77d6641d1)
- `src/fields/CronField.ts:183` ConditionalExpression — `!aIsNumber && !bIsNumber` -> `false` (attempts 1, commit 9be90e73f677d5545eb2c0f74bf800ee4454573b)
- `src/fields/CronField.ts:183` LogicalOperator — `!aIsNumber && !bIsNumber` -> `!aIsNumber || !bIsNumber` (attempts 1, commit 9bd5cf45d343e86d073ea4737baf89b608f269c5)
- `src/fields/CronField.ts:183` BooleanLiteral — `!aIsNumber` -> `aIsNumber` (attempts 1, commit b09bf910e6f8d3acc3d1851bfeba056404277ab0)
- `src/fields/CronField.ts:183` BooleanLiteral — `!bIsNumber` -> `bIsNumber` (attempts 1, commit 8dd0aa5c7eb7cd60efff11fbd619ad4f51eaf461)
- `src/fields/CronField.ts:184` UnaryOperator — `-1` -> `+1` (attempts 1, commit 3e2eede157a74a3c226bf9bcc60646e7ae01df1f)
- `src/fields/CronField.ts:197` ArithmeticOperator — `values.length - 1` -> `values.length + 1` (attempts 1, commit 062e0df5e2029ed826e17037f3494130d549d548)
- `src/fields/CronField.ts:203` EqualityOperator — `i < values.length` -> `i <= values.length` (attempts 1, commit c81761441bf7b512be75dcf0c92871da4b7138f6)
- `src/fields/CronField.ts:240` ConditionalExpression — `this.chars.length > 0` -> `true` (attempts 2, commit 6fb9b7a0847d7b4b373819dfeb23a35161eeb34d)
- `src/fields/CronField.ts:240` EqualityOperator — `this.chars.length > 0` -> `this.chars.length >= 0` (attempts 1, commit baf125b3fd8e25f072d5c016eeba899e3ea9bbf8)
- `src/fields/CronField.ts:240` StringLiteral — `''` -> `"Stryker was here!"` (attempts 2, commit 40d42abce62714e28b0d8c92523b678ad202ba3f)
- `src/fields/CronField.ts:240` StringLiteral — `''` -> `"Stryker was here!"` (attempts 1, commit 36b29cfe548897581714c979615a1b21f809528e)
- `src/fields/CronField.ts:245` ConditionalExpression — `value >= this.min` -> `true` (attempts 1, commit e19673e61471b6a67da9984ec821a04c858df0c1)
- `src/fields/CronField.ts:270` ArithmeticOperator — `this.max - this.min` -> `this.max + this.min` (attempts 1, commit 5b579ed26eb1c252dbc7456945ca9c7536159577)
- `src/fields/CronField.ts:270` ArithmeticOperator — `i + this.min` -> `i - this.min` (attempts 1, commit b8305e7dfb4097dddb73636f5587a424e2474b01)

## 3. What I Refused to Touch

| Mutant | Location | Mutator | Attempts | Status | Reason |
| --- | --- | --- | --- | --- | --- |
| `src-crondate-42` | `src/CronDate.ts:64` | ConditionalExpression | 2 | skipped | Mutant src-crondate-42 survived the new tests (1 remaining). |
| `src-crondate-44` | `src/CronDate.ts:64` | ConditionalExpression | 2 | skipped | Test run 1/3 failed with exit code 1: FAIL tests/CronDate.test.ts ● CronDate › parse cron date formats with another timezone › does not reconvert a date already in the requested timezone expect(jest.fn()).not.toHaveBeenCalled() Expected number of calls: 0 Received number of calls: 1 1: {"fixed": 0}, {} [0m [90m 530 |[39m expect(sameZone[33m.[39mtoISOString())[33m.[39mtoBe([32m'2021-01-04T08:00:00.000Z'[39m)[33m;[39m [90m 5... |
| `src-crondate-155` | `src/CronDate.ts:368` | ConditionalExpression | 3 | skipped | Typecheck failed with exit code 1: tests\CronDate.test.ts:433:67 ✖ 433:67 Argument of type DateTime<boolean> is not assignable to parameter of type DateTime<true> | DateTime<false>. Type DateTime<boolean> is not assignable to type DateTime<false>. Type boolean is not assignable to type false. 1 error > cron-parser@5.10.7 test:types > npm run build && tsd > cron-parser@5.10.7 build > npm run clean && tsc -p tsconfig.json > cron-pars... |
| `src-crondate-302` | `src/CronDate.ts:652` | ConditionalExpression | 2 | skipped | Mutant src-crondate-302 survived the new tests (1 remaining). |
| `src-crondate-304` | `src/CronDate.ts:652` | ConditionalExpression | 2 | skipped | Test run 1/3 failed with exit code 1: FAIL tests/CronDate.test.ts ● CronDate › records no DST start window when skipped wall-clock hours come without an increasing offset expect(received).toBe(expected) // Object.is equality Expected: "2025-10-26T04:00:00.000Z" Received: "2025-10-26T04:30:00.000Z" [0m [90m 621 |[39m expect(fallBack[33m.[39mgetHours())[33m.[39mtoBe([35m5[39m)[33m;[39m [90m 622 |[39m expect(fallBack[33m.[... |
| `src-crondate-307` | `src/CronDate.ts:652` | ConditionalExpression | 2 | skipped | Mutant src-crondate-307 survived the new tests (1 remaining). |
| `src-cronexpressionparser-161` | `src/CronExpressionParser.ts:292` | LogicalOperator | 2 | skipped | Test run 1/3 failed with exit code 1: FAIL tests/CronExpressionParser.test.ts ● CronExpressionParser › invalid expression › a hashed range in front of hashed steps still counts the steps against the value cap expect(received).toThrow(expected) Expected substring: "Constraint error, too many values in DayOfWeek field, expected at most 256" Received message: "CronDayOfWeek Validation error, duplicate values found: 0" [0m [90m 254 |[3... |
| `src-cronexpressionparser-172` | `src/CronExpressionParser.ts:302` | ArithmeticOperator | 2 | skipped | Mutant src-cronexpressionparser-172 survived the new tests (1 remaining). |
| `src-cronexpressionparser-173` | `src/CronExpressionParser.ts:302` | ArithmeticOperator | 2 | skipped | Mutant src-cronexpressionparser-173 survived the new tests (1 remaining). |
| `src-cronexpressionparser-177` | `src/CronExpressionParser.ts:307` | LogicalOperator | 2 | skipped | Mutant src-cronexpressionparser-177 survived the new tests (1 remaining). |
| `src-cronexpressionparser-191` | `src/CronExpressionParser.ts:323` | ArithmeticOperator | 2 | skipped | Mutant src-cronexpressionparser-191 survived the new tests (1 remaining). |
| `src-cronexpressionparser-192` | `src/CronExpressionParser.ts:323` | ArithmeticOperator | 2 | skipped | Mutant src-cronexpressionparser-192 survived the new tests (1 remaining). |
| `src-cronexpressionparser-351` | `src/CronExpressionParser.ts:519` | LogicalOperator | 2 | skipped | Mutant src-cronexpressionparser-351 survived the new tests (1 remaining). |
| `src-cronexpressionparser-352` | `src/CronExpressionParser.ts:519` | ConditionalExpression | 2 | skipped | Mutant src-cronexpressionparser-352 survived the new tests (2 remaining). |
| `src-cronexpressionparser-353` | `src/CronExpressionParser.ts:519` | LogicalOperator | 2 | skipped | Mutant src-cronexpressionparser-353 survived the new tests (2 remaining). |
| `src-cronexpressionparser-356` | `src/CronExpressionParser.ts:519` | ConditionalExpression | 2 | skipped | Mutant src-cronexpressionparser-356 survived the new tests (1 remaining). |
| `src-cronexpressionparser-425` | `src/CronExpressionParser.ts:580` | UnaryOperator | 2 | skipped | Mutant src-cronexpressionparser-425 survived the new tests (1 remaining). |
| `src-cronfieldcollection-163` | `src/CronFieldCollection.ts:328` | ConditionalExpression | 2 | skipped | Mutant src-cronfieldcollection-163 survived the new tests (1 remaining). |
| `src-cronfieldcollection-165` | `src/CronFieldCollection.ts:328` | ConditionalExpression | 2 | skipped | Mutant src-cronfieldcollection-165 survived the new tests (1 remaining). |
| `src-cronfieldcollection-268` | `src/CronFieldCollection.ts:398` | ConditionalExpression | 2 | skipped | Test run 1/3 failed with exit code 1: FAIL tests/CronFieldCollection.test.ts ● CronFieldCollection › stringifyField › uses the single selected month day count when stringifying a full day-of-month range expect(received).toEqual(expected) // deep equality Expected: "*" Received: "1-28" [0m [90m 330 |[39m })[33m;[39m [90m 331 |[39m [31m[1m>[22m[39m[90m 332 |[39m expect(cronFields[33m.[39mstringifyField(dayOfMonth))[33m.... |
| `src-fields-crondayofmonth-32` | `src/fields/CronDayOfMonth.ts:54` | Regex | 2 | skipped | Mutant src-fields-crondayofmonth-32 survived the new tests (3 remaining). |
| `src-fields-crondayofmonth-33` | `src/fields/CronDayOfMonth.ts:54` | Regex | 2 | skipped | Mutant src-fields-crondayofmonth-33 survived the new tests (3 remaining). |
| `src-fields-crondayofmonth-37` | `src/fields/CronDayOfMonth.ts:54` | Regex | 2 | skipped | Mutant src-fields-crondayofmonth-37 survived the new tests (2 remaining). |
| `src-fields-crondayofmonth-39` | `src/fields/CronDayOfMonth.ts:54` | Regex | 2 | skipped | Mutant src-fields-crondayofmonth-39 survived the new tests (2 remaining). |
| `src-fields-cronfield-6` | `src/fields/CronField.ts:44` | BlockStatement | 2 | skipped | Mutant src-fields-cronfield-6 survived the new tests (0 remaining). |
| `src-fields-cronfield-9` | `src/fields/CronField.ts:52` | BlockStatement | 2 | skipped | Mutant src-fields-cronfield-9 survived the new tests (0 remaining). |
| `src-fields-cronfield-12` | `src/fields/CronField.ts:60` | BlockStatement | 2 | skipped | Mutant src-fields-cronfield-12 survived the new tests (0 remaining). |
| `src-fields-cronfield-58` | `src/fields/CronField.ts:110` | StringLiteral | 2 | skipped | Typecheck failed with exit code 1: tests\CronField.test.ts:171:29 ✖ 171:29 Conversion of type "5L"[] to type DayOfWeekRange[] may be a mistake because neither type sufficiently overlaps with the other. If this was intentional, convert the expression to unknown first. Type "5L" is not comparable to type DayOfWeekRange. 1 error > cron-parser@5.10.7 test:types > npm run build && tsd > cron-parser@5.10.7 build > npm run clean && tsc -p... |
| `src-cronexpression-1` | `src/CronExpression.ts:23` | StringLiteral | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-2` | `src/CronExpression.ts:42` | BooleanLiteral | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-11` | `src/CronExpression.ts:57` | ConditionalExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-19` | `src/CronExpression.ts:59` | EqualityOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-26` | `src/CronExpression.ts:61` | EqualityOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-31` | `src/CronExpression.ts:89` | ConditionalExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-32` | `src/CronExpression.ts:89` | ConditionalExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-41` | `src/CronExpression.ts:113` | ArithmeticOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-44` | `src/CronExpression.ts:129` | ArithmeticOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-46` | `src/CronExpression.ts:130` | ConditionalExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-48` | `src/CronExpression.ts:130` | BlockStatement | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-58` | `src/CronExpression.ts:160` | MethodExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-62` | `src/CronExpression.ts:174` | LogicalOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-86` | `src/CronExpression.ts:201` | MethodExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-99` | `src/CronExpression.ts:219` | MethodExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-132` | `src/CronExpression.ts:302` | EqualityOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-142` | `src/CronExpression.ts:306` | BlockStatement | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-151` | `src/CronExpression.ts:314` | BlockStatement | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-161` | `src/CronExpression.ts:354` | ConditionalExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-162` | `src/CronExpression.ts:354` | LogicalOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-221` | `src/CronExpression.ts:423` | LogicalOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-244` | `src/CronExpression.ts:454` | ConditionalExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-269` | `src/CronExpression.ts:475` | CallExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-279` | `src/CronExpression.ts:487` | ArithmeticOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-280` | `src/CronExpression.ts:487` | ArithmeticOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-282` | `src/CronExpression.ts:488` | EqualityOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-284` | `src/CronExpression.ts:488` | UpdateOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-295` | `src/CronExpression.ts:492` | ConditionalExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-297` | `src/CronExpression.ts:492` | ConditionalExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-298` | `src/CronExpression.ts:492` | EqualityOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-299` | `src/CronExpression.ts:492` | EqualityOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-310` | `src/CronExpression.ts:511` | ConditionalExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-314` | `src/CronExpression.ts:511` | BlockStatement | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpression-346` | `src/CronExpression.ts:544` | EqualityOperator | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpressionparser-436` | `src/CronExpressionParser.ts:586` | Regex | 1 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpressionparser-435` | `src/CronExpressionParser.ts:586` | Regex | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-cronexpressionparser-459` | `src/CronExpressionParser.ts:609` | OptionalChaining | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-fields-cronhour-0` | `src/fields/CronHour.ts:6` | ArrayDeclaration | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-fields-cronminute-0` | `src/fields/CronMinute.ts:6` | ArrayDeclaration | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-fields-cronmonth-0` | `src/fields/CronMonth.ts:7` | ArrayDeclaration | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-fields-cronmonth-6` | `src/fields/CronMonth.ts:38` | CallExpression | 0 | pending | Stopped before completion (budget or shift time cutoff) |
| `src-fields-cronsecond-0` | `src/fields/CronSecond.ts:6` | ArrayDeclaration | 0 | pending | Stopped before completion (budget or shift time cutoff) |

## 4. Crash & Recovery Timeline

- `2026-12-19T11:17:04.349Z` **shift_started** (system)
- `2026-12-19T11:17:04.365Z` **scout_completed** (scout)
- `2026-12-19T11:32:41.205Z` **mutant_retry** [src-fields-crondayofmonth-11] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronField.test.ts ● CronField › fromMonth › keeps the L character when filtering day-of-month values against a single month expect(received).toEqual(expected) // deep equality - Expected - 0 + Received + 1 Array [ + 29, "L", ] [0m [90m 104 |[39m test([32m'keeps the L character when filtering day-of-month values against a single month'[39m[33m,[39m () [33m=>[39m { [90m 105 |[3...
- `2026-12-19T11:33:53.110Z` **mutant_killed** [src-fields-crondayofmonth-11] (gatekeeper)
- `2026-12-19T11:35:09.761Z` **mutant_retry** [src-fields-crondayofmonth-32] (gatekeeper) — Mutant src-fields-crondayofmonth-32 survived the new tests (2 remaining).
- `2026-12-19T11:36:49.239Z` **mutant_skipped** [src-fields-crondayofmonth-32] (gatekeeper) — Mutant src-fields-crondayofmonth-32 survived the new tests (3 remaining).
- `2026-12-19T11:37:47.618Z` **mutant_retry** [src-fields-crondayofmonth-33] (gatekeeper) — Mutant src-fields-crondayofmonth-33 survived the new tests (3 remaining).
- `2026-12-19T11:39:06.993Z` **mutant_skipped** [src-fields-crondayofmonth-33] (gatekeeper) — Mutant src-fields-crondayofmonth-33 survived the new tests (3 remaining).
- `2026-12-19T11:39:51.818Z` **mutant_retry** [src-fields-crondayofmonth-37] (gatekeeper) — Mutant src-fields-crondayofmonth-37 survived the new tests (1 remaining).
- `2026-12-19T11:40:48.953Z` **mutant_skipped** [src-fields-crondayofmonth-37] (gatekeeper) — Mutant src-fields-crondayofmonth-37 survived the new tests (2 remaining).
- `2026-12-19T11:42:12.270Z` **mutant_retry** [src-fields-crondayofmonth-39] (gatekeeper) — Mutant src-fields-crondayofmonth-39 survived the new tests (3 remaining).
- `2026-12-19T11:42:58.852Z` **mutant_skipped** [src-fields-crondayofmonth-39] (gatekeeper) — Mutant src-fields-crondayofmonth-39 survived the new tests (2 remaining).
- `2026-12-19T11:43:48.513Z` **mutant_killed** [src-fields-crondayofweek-7] (gatekeeper)
- `2026-12-19T11:44:37.004Z` **mutant_killed** [src-fields-crondayofweek-16] (gatekeeper)
- `2026-12-19T11:45:31.713Z` **mutant_killed** [src-fields-crondayofweek-17] (gatekeeper)
- `2026-12-19T11:46:21.491Z` **mutant_killed** [src-fields-crondayofweek-18] (gatekeeper)
- `2026-12-19T11:47:22.267Z` **mutant_killed** [src-fields-crondayofweek-19] (gatekeeper)
- `2026-12-19T11:48:20.994Z` **mutant_killed** [src-cronfieldcollection-73] (gatekeeper)
- `2026-12-19T11:49:56.247Z` **mutant_killed** [src-cronfieldcollection-87] (gatekeeper)
- `2026-12-19T11:52:23.511Z` **mutant_killed** [src-cronfieldcollection-91] (gatekeeper)
- `2026-12-19T11:54:17.657Z` **mutant_killed** [src-cronfieldcollection-92] (gatekeeper)
- `2026-12-19T11:57:57.953Z` **mutant_killed** [src-cronfieldcollection-93] (gatekeeper)
- `2026-12-19T12:00:46.909Z` **mutant_killed** [src-cronfieldcollection-96] (gatekeeper)
- `2026-12-19T12:02:05.244Z` **mutant_killed** [src-cronfieldcollection-108] (gatekeeper)
- `2026-12-19T12:03:41.234Z` **mutant_killed** [src-cronfieldcollection-141] (gatekeeper)
- `2026-12-19T12:06:55.247Z` **mutant_killed** [src-cronfieldcollection-152] (gatekeeper)
- `2026-12-19T12:08:25.147Z` **mutant_retry** [src-cronfieldcollection-163] (gatekeeper) — Mutant src-cronfieldcollection-163 survived the new tests (1 remaining).
- `2026-12-19T12:09:07.100Z` **mutant_skipped** [src-cronfieldcollection-163] (gatekeeper) — Mutant src-cronfieldcollection-163 survived the new tests (1 remaining).
- `2026-12-19T12:09:51.714Z` **mutant_retry** [src-cronfieldcollection-165] (gatekeeper) — Mutant src-cronfieldcollection-165 survived the new tests (1 remaining).
- `2026-12-19T12:11:08.063Z` **mutant_skipped** [src-cronfieldcollection-165] (gatekeeper) — Mutant src-cronfieldcollection-165 survived the new tests (1 remaining).
- `2026-12-19T12:12:44.255Z` **mutant_killed** [src-cronfieldcollection-169] (gatekeeper)
- `2026-12-19T12:14:21.280Z` **mutant_retry** [src-cronfieldcollection-186] (gatekeeper) — Mutant src-cronfieldcollection-186 survived the new tests (1 remaining).
- `2026-12-19T12:16:09.670Z` **mutant_killed** [src-cronfieldcollection-186] (gatekeeper)
- `2026-12-19T12:18:32.511Z` **mutant_killed** [src-cronfieldcollection-209] (gatekeeper)
- `2026-12-19T12:19:59.489Z` **mutant_killed** [src-cronfieldcollection-215] (gatekeeper)
- `2026-12-19T12:24:39.311Z` **mutant_killed** [src-cronfieldcollection-227] (gatekeeper)
- `2026-12-19T12:25:46.127Z` **mutant_killed** [src-cronfieldcollection-239] (gatekeeper)
- `2026-12-19T12:27:04.935Z` **mutant_retry** [src-cronfieldcollection-268] (gatekeeper) — Mutant src-cronfieldcollection-268 survived the new tests (1 remaining).
- `2026-12-19T12:28:32.774Z` **mutant_skipped** [src-cronfieldcollection-268] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronFieldCollection.test.ts ● CronFieldCollection › stringifyField › uses the single selected month day count when stringifying a full day-of-month range expect(received).toEqual(expected) // deep equality Expected: "*" Received: "1-28" [0m [90m 330 |[39m })[33m;[39m [90m 331 |[39m [31m[1m>[22m[39m[90m 332 |[39m expect(cronFields[33m.[39mstringifyField(dayOfMonth))[33m....
- `2026-12-19T12:29:34.065Z` **mutant_killed** [src-cronfieldcollection-75] (gatekeeper)
- `2026-12-19T12:31:20.814Z` **mutant_killed** [src-cronfieldcollection-99] (gatekeeper)
- `2026-12-19T12:33:09.784Z` **mutant_killed** [src-cronfieldcollection-153] (gatekeeper)
- `2026-12-19T12:35:51.767Z` **mutant_killed** [src-cronfieldcollection-271] (gatekeeper)
- `2026-12-19T12:37:45.568Z` **mutant_killed** [src-cronfieldcollection-210] (gatekeeper)
- `2026-12-19T12:40:57.372Z` **mutant_killed** [src-cronfieldcollection-216] (gatekeeper)
- `2026-12-19T12:45:43.291Z` **mutant_killed** [src-cronfieldcollection-230] (gatekeeper)
- `2026-12-19T12:46:54.405Z` **mutant_killed** [src-cronfieldcollection-242] (gatekeeper)
- `2026-12-19T12:48:31.920Z` **mutant_killed** [src-cronfieldcollection-95] (gatekeeper)
- `2026-12-19T12:49:58.872Z` **mutant_killed** [src-cronfieldcollection-98] (gatekeeper)
- `2026-12-19T12:50:51.810Z` **mutant_killed** [src-fields-cronfield-76] (gatekeeper)
- `2026-12-19T12:52:10.183Z` **mutant_killed** [src-fields-cronfield-80] (gatekeeper)
- `2026-12-19T12:53:11.642Z` **mutant_killed** [src-fields-cronfield-82] (gatekeeper)
- `2026-12-19T12:55:14.947Z` **mutant_killed** [src-fields-cronfield-84] (gatekeeper)
- `2026-12-19T12:56:28.959Z` **mutant_killed** [src-fields-cronfield-85] (gatekeeper)
- `2026-12-19T12:57:33.122Z` **mutant_killed** [src-fields-cronfield-86] (gatekeeper)
- `2026-12-19T12:58:38.825Z` **mutant_killed** [src-fields-cronfield-105] (gatekeeper)
- `2026-12-19T12:59:44.664Z` **mutant_retry** [src-fields-cronfield-117] (gatekeeper) — Typecheck failed with exit code 1: tests\CronField.test.ts:47:34 ✖ 47:34 Conversion of type 60[] to type (0 | 2 | 1 | 3 | 4 | 8 | 16 | 32 | 5 | 6 | 10 | 7 | 12 | 11 | 14 | 9 | 13 | 15 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 50 | 26 | 27 | 28 | 29 | 30 | 31 | 33 | 34 | 35 | 36 | 37 | 38 | 39 | 40 | 41 | ... 16 more ... | 59)[] may be a mistake because neither type sufficiently overlaps with the other. If this was intentional,...
- `2026-12-19T13:01:02.568Z` **mutant_killed** [src-fields-cronfield-117] (gatekeeper)
- `2026-12-19T13:04:09.768Z` **mutant_killed** [src-fields-cronfield-119] (gatekeeper)
- `2026-12-19T13:06:12.695Z` **mutant_killed** [src-fields-cronfield-132] (gatekeeper)
- `2026-12-19T13:07:44.188Z` **mutant_killed** [src-fields-cronfield-94] (gatekeeper)
- `2026-12-19T13:09:49.995Z` **mutant_killed** [src-fields-cronfield-167] (gatekeeper)
- `2026-12-19T13:12:57.376Z` **mutant_killed** [src-fields-cronfield-169] (gatekeeper)
- `2026-12-19T13:14:22.430Z` **mutant_retry** [src-fields-cronfield-6] (gatekeeper) — Mutant src-fields-cronfield-6 survived the new tests (0 remaining).
- `2026-12-19T13:15:14.410Z` **mutant_skipped** [src-fields-cronfield-6] (gatekeeper) — Mutant src-fields-cronfield-6 survived the new tests (0 remaining).
- `2026-12-19T13:18:06.745Z` **mutant_retry** [src-fields-cronfield-9] (gatekeeper) — Mutant src-fields-cronfield-9 survived the new tests (0 remaining).
- `2026-12-19T13:19:14.425Z` **mutant_skipped** [src-fields-cronfield-9] (gatekeeper) — Mutant src-fields-cronfield-9 survived the new tests (0 remaining).
- `2026-12-19T13:20:04.722Z` **mutant_retry** [src-fields-cronfield-12] (gatekeeper) — Mutant src-fields-cronfield-12 survived the new tests (0 remaining).
- `2026-12-19T13:21:02.432Z` **mutant_skipped** [src-fields-cronfield-12] (gatekeeper) — Mutant src-fields-cronfield-12 survived the new tests (0 remaining).
- `2026-12-19T13:21:52.710Z` **mutant_killed** [src-fields-cronfield-89] (gatekeeper)
- `2026-12-19T13:25:09.685Z` **mutant_killed** [src-fields-cronfield-0] (gatekeeper)
- `2026-12-19T13:26:47.886Z` **mutant_retry** [src-fields-cronfield-1] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronField.test.ts ● CronField › derives hasQuestionMarkChar from a literal question mark in the raw value or values CronDayOfWeek Validation error, got value ? expected range 0-7 or chars L [0m [90m 247 |[39m [36mconst[39m isValidRange [33m=[39m [36mthis[39m[33m.[39m[33m#[39mvalues[33m.[39mevery(rangeTest)[33m;[39m [90m 248 |[39m [36mif[39m ([33m![39misValidRange)...
- `2026-12-19T13:28:29.116Z` **mutant_killed** [src-fields-cronfield-1] (gatekeeper)
- `2026-12-19T13:29:37.076Z` **mutant_killed** [src-fields-cronfield-2] (gatekeeper)
- `2026-12-19T13:31:18.632Z` **mutant_killed** [src-fields-cronfield-3] (gatekeeper)
- `2026-12-19T13:32:55.122Z` **mutant_killed** [src-fields-cronfield-4] (gatekeeper)
- `2026-12-19T13:34:12.287Z` **mutant_retry** [src-fields-cronfield-5] (gatekeeper) — Typecheck failed with exit code 1: tests\CronField.test.ts:197:11 ✖ 197:11 options.rawValue is of type unknown. 1 error > cron-parser@5.10.7 test:types > npm run build && tsd > cron-parser@5.10.7 build > npm run clean && tsc -p tsconfig.json > cron-parser@5.10.7 clean > rimraf dist
- `2026-12-19T13:35:16.186Z` **mutant_killed** [src-fields-cronfield-5] (gatekeeper)
- `2026-12-19T13:36:53.897Z` **mutant_killed** [src-fields-cronfield-27] (gatekeeper)
- `2026-12-19T13:38:02.782Z` **mutant_killed** [src-fields-cronfield-48] (gatekeeper)
- `2026-12-19T13:39:18.027Z` **mutant_retry** [src-fields-cronfield-58] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronField.test.ts ● CronField › derives hasLastChar only when an L appears in the raw value or the values expect(received).toBe(expected) // Object.is equality Expected: true Received: false [0m [90m 154 |[39m [36mconst[39m lastWeekdayField [33m=[39m [36mnew[39m [33mCronDayOfWeek[39m([[32m'5L'[39m] [36mas[39m [33mDayOfWeekRange[39m[])[33m;[39m [90m 155 |[39m expect(...
- `2026-12-19T13:40:45.697Z` **mutant_skipped** [src-fields-cronfield-58] (gatekeeper) — Typecheck failed with exit code 1: tests\CronField.test.ts:171:29 ✖ 171:29 Conversion of type "5L"[] to type DayOfWeekRange[] may be a mistake because neither type sufficiently overlaps with the other. If this was intentional, convert the expression to unknown first. Type "5L" is not comparable to type DayOfWeekRange. 1 error > cron-parser@5.10.7 test:types > npm run build && tsd > cron-parser@5.10.7 build > npm run clean && tsc -p...
- `2026-12-19T13:42:57.432Z` **mutant_killed** [src-fields-cronfield-63] (gatekeeper)
- `2026-12-19T13:44:42.931Z` **mutant_killed** [src-fields-cronfield-87] (gatekeeper)
- `2026-12-19T13:45:55.863Z` **mutant_killed** [src-fields-cronfield-88] (gatekeeper)
- `2026-12-19T13:47:20.066Z` **mutant_retry** [src-fields-cronfield-122] (gatekeeper) — Mutant src-fields-cronfield-122 survived the new tests (1 remaining).
- `2026-12-19T13:50:02.803Z` **mutant_killed** [src-fields-cronfield-122] (gatekeeper)
- `2026-12-19T13:53:45.572Z` **mutant_killed** [src-fields-cronfield-123] (gatekeeper)
- `2026-12-19T13:55:55.851Z` **mutant_killed** [src-fields-cronfield-13] (gatekeeper)
- `2026-12-19T13:57:02.050Z` **mutant_retry** [src-crondate-42] (gatekeeper) — Mutant src-crondate-42 survived the new tests (1 remaining).
- `2026-12-19T13:58:36.093Z` **mutant_skipped** [src-crondate-42] (gatekeeper) — Mutant src-crondate-42 survived the new tests (1 remaining).
- `2026-12-19T14:01:13.027Z` **mutant_retry** [src-crondate-44] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronDate.test.ts ● CronDate › parse cron date formats with another timezone › keeps an explicit offset from the input string when no timezone is given expect(received).toBe(expected) // Object.is equality Expected: 60 Received: -0 [0m [90m 538 |[39m test([32m'keeps an explicit offset from the input string when no timezone is given'[39m[33m,[39m () [33m=>[39m { [90m 539 |[39m ...
- `2026-12-19T14:04:40.933Z` **mutant_skipped** [src-crondate-44] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronDate.test.ts ● CronDate › parse cron date formats with another timezone › does not reconvert a date already in the requested timezone expect(jest.fn()).not.toHaveBeenCalled() Expected number of calls: 0 Received number of calls: 1 1: {"fixed": 0}, {} [0m [90m 530 |[39m expect(sameZone[33m.[39mtoISOString())[33m.[39mtoBe([32m'2021-01-04T08:00:00.000Z'[39m)[33m;[39m [90m 5...
- `2026-12-19T14:05:23.884Z` **mutant_killed** [src-crondate-45] (gatekeeper)
- `2026-12-19T14:06:29.469Z` **mutant_killed** [src-crondate-56] (gatekeeper)
- `2026-12-19T14:07:50.006Z` **mutant_killed** [src-crondate-59] (gatekeeper)
- `2026-12-19T14:14:13.744Z` **provider_key_rotated** [src-crondate-155] (system) — Provider rate limit or free quota reached; rotated to next configured credential.
- `2026-12-19T14:22:16.414Z` **mutant_skipped** [src-crondate-155] (gatekeeper) — Typecheck failed with exit code 1: tests\CronDate.test.ts:433:67 ✖ 433:67 Argument of type DateTime<boolean> is not assignable to parameter of type DateTime<true> | DateTime<false>. Type DateTime<boolean> is not assignable to type DateTime<false>. Type boolean is not assignable to type false. 1 error > cron-parser@5.10.7 test:types > npm run build && tsd > cron-parser@5.10.7 build > npm run clean && tsc -p tsconfig.json > cron-pars...
- `2026-12-19T14:25:14.945Z` **mutant_retry** [src-crondate-156] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronDate.test.ts ● CronDate › getRepeatedTimeShift short-circuits without re-querying the zone when the day had no backward shift expect(jest.fn()).toHaveBeenCalledTimes(expected) Expected number of calls: 2 Received number of calls: 1 [0m [90m 424 |[39m [90m// One lookup for the instant itself and one for the same time a day earlier.[39m [90m 425 |[39m [90m// A zero shift must ...
- `2026-12-19T14:28:38.902Z` **mutant_killed** [src-crondate-156] (gatekeeper)
- `2026-12-19T14:30:18.383Z` **mutant_killed** [src-crondate-209] (gatekeeper)
- `2026-12-19T14:31:49.432Z` **mutant_killed** [src-crondate-257] (gatekeeper)
- `2026-12-19T14:35:19.600Z` **mutant_killed** [src-crondate-287] (gatekeeper)
- `2026-12-19T14:37:48.303Z` **mutant_killed** [src-crondate-289] (gatekeeper)
- `2026-12-19T14:39:27.412Z` **mutant_killed** [src-crondate-290] (gatekeeper)
- `2026-12-19T14:42:12.778Z` **mutant_killed** [src-crondate-301] (gatekeeper)
- `2026-12-19T14:45:02.462Z` **mutant_retry** [src-crondate-302] (gatekeeper) — Mutant src-crondate-302 survived the new tests (1 remaining).
- `2026-12-19T14:46:23.666Z` **mutant_skipped** [src-crondate-302] (gatekeeper) — Mutant src-crondate-302 survived the new tests (1 remaining).
- `2026-12-19T14:48:02.932Z` **mutant_retry** [src-crondate-304] (gatekeeper) — Mutant src-crondate-304 survived the new tests (2 remaining).
- `2026-12-19T14:51:15.667Z` **mutant_skipped** [src-crondate-304] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronDate.test.ts ● CronDate › records no DST start window when skipped wall-clock hours come without an increasing offset expect(received).toBe(expected) // Object.is equality Expected: "2025-10-26T04:00:00.000Z" Received: "2025-10-26T04:30:00.000Z" [0m [90m 621 |[39m expect(fallBack[33m.[39mgetHours())[33m.[39mtoBe([35m5[39m)[33m;[39m [90m 622 |[39m expect(fallBack[33m.[...
- `2026-12-19T14:52:33.654Z` **mutant_killed** [src-crondate-305] (gatekeeper)
- `2026-12-19T14:55:28.880Z` **mutant_retry** [src-crondate-307] (gatekeeper) — Mutant src-crondate-307 survived the new tests (1 remaining).
- `2026-12-19T14:58:25.394Z` **mutant_skipped** [src-crondate-307] (gatekeeper) — Mutant src-crondate-307 survived the new tests (1 remaining).
- `2026-12-19T14:59:46.367Z` **mutant_killed** [src-crondate-311] (gatekeeper)
- `2026-12-19T15:01:40.333Z` **mutant_killed** [src-crondate-46] (gatekeeper)
- `2026-12-19T15:03:09.673Z` **mutant_killed** [src-crondate-58] (gatekeeper)
- `2026-12-19T15:05:30.284Z` **mutant_killed** [src-crondate-61] (gatekeeper)
- `2026-12-19T15:06:26.246Z` **mutant_killed** [src-crondate-260] (gatekeeper)
- `2026-12-19T15:07:55.711Z` **mutant_killed** [src-crondate-261] (gatekeeper)
- `2026-12-19T15:09:33.923Z` **mutant_killed** [src-crondate-263] (gatekeeper)
- `2026-12-19T15:11:05.083Z` **mutant_killed** [src-cronexpressionparser-47] (gatekeeper)
- `2026-12-19T15:13:53.405Z` **mutant_killed** [src-cronexpressionparser-78] (gatekeeper)
- `2026-12-19T15:15:31.058Z` **mutant_killed** [src-cronexpressionparser-80] (gatekeeper)
- `2026-12-19T15:17:11.753Z` **mutant_killed** [src-cronexpressionparser-88] (gatekeeper)
- `2026-12-19T15:22:45.396Z` **mutant_retry** [src-cronexpressionparser-161] (gatekeeper) — Tirion worker did not succeed: Tirion command failed: Command failed: tirion --prompt Fix exactly one surviving mutation-testing mutant by strengthening the target test file.

Mutant ID: src-cronexpressionparser-161
Source file: src/CronExpressionParser.ts
Line: 292
Mutator name: LogicalOperator
Attempt number: 1
Original code: min && max
Mutated code: min || max

Source excerpt:
```
277 |    * @param {number} [hashedMax] - Optional upper bound for a plain hashed value, defaulting to `constraints.max`.
278 |    * @private
279 |    */
280 |   static #parseHashed(
281 |     value: string,
282 |     constraints: CronConstraints,
283 |     rand: PRNG,
284 |     field: CronUnit,
285 |     strict: boolean,
286 |     hashedMax?: number,
287 |   ): string {
288 |     const randomValue = rand();
289 |     let count = 0;
290 |     return value.replace(/H(?:\((\d+)-(\d+)\))?(?:\/(\d+))?/g, (_, min, max, step) => {
291 |       // H(range)/step
292 |       if (min && max && step) {
293 |         const minNum = parseInt(min, 10);
294 |         const maxNum = parseInt(max, 10);
295 |         const stepNum = parseInt(step, 10);
296 | 
297 |         if (stepNum <= 0) {
298 |           throw new Error(`Invalid step: ${stepNum}, must be positive`);
299 |         }
300 | 
301 |         const range = CronExpressionParser.#hashedRange(minNum, maxNum, constraints, field, strict);
302 |         count += Math.ceil((range.max - range.min + 1) / stepNum);
303 |         CronExpressionParser.#assertMaxFieldValues(field, count);
304 |         return CronExpressionParser.#hashedStep(randomValue, range.min, range.max, stepNum, field, strict);
305 |       }
306 |       // H(range)
307 |       else if (min && max) {
```

Target test file: tests/CronExpressionParser.test.ts

Strict guardrails:
- ONLY modify or create tests/CronExpressionParser.test.ts.
- NEVER modify production files under src/**/*.ts, package.json, tsconfig.json, ESLint config, or Stryker config.
- Write meaningful behavioral assertions that kill the mutant (fail on the mutated code, pass on the original code).
- Do not delete existing tests.
- Shell and memory tools are disabled in headless mode; do NOT run shell commands, tests, git, or memory tools. The Gatekeeper agent runs Jest, Stryker, lint, and typecheck automatically after you finish.
- Do NOT read package.json, jest.config.js, tsconfig.json, stryker.config.mjs, reports/mutation.json, or node_modules/.
- Work directly from the source excerpt and test context below; read extra slices only if genuinely missing, apply one focused edit to tests/CronExpressionParser.test.ts, and stop immediately.

Existing test context:
```
import CronDate from '../src/CronDate';
import { CronExpression, CronExpressionOptions, TIME_SPAN_OUT_OF_BOUNDS_ERROR_MESSAGE } from '../src/CronExpression';
import { CronExpressionParser } from '../src/CronExpressionParser';
import { CronFieldCollection } from '../src/CronFieldCollection';
import { CronDayOfMonth, MonthRange } from '../src/fields';

describe('CronExpressionParser', () => {
  describe('invalid expression', () => {
    test('value out of the range', () => {
      expect(() => CronExpressionParser.parse('61 * * * * *')).toThrow(
        'Constraint error, got value 61 expected range 0-59',
      );
    });

    test('second value out of the range', () => {
      expect(() => CronExpressionParser.parse('-1 * * * * *')).toThrow(
        'Constraint error, got range NaN-1 expected range 0-59',
      );
    });

// ...
          { expression: 'H/5 * * * * *', expected: '*/5 * * * * *' },
          { expression: 'H(10-20) * * * *', expected: '0 16 * * * *' },
          { expression: 'H(0-29)/10 * * * *', expected: '0 5,15,25 * * * *' },
          { expression: 'H(5-10)/3 * * * * *', expected: '6,9 * * * * *' },
          { expression: '0 0 0 H/2 * *', expected: '0 0 0 2-30/2 * *' },
          { expression: '* H H(9-20)/3 * * 1-5', expected: '* 34 10-19/3 * * 1-5' },
          { expression: '* * * * * H#1', expected: '* * * * * 0#1' },
        ];

        for (const { expression, expected } of expressions) {
          expect(CronExpressionParser.parse(expression, options).stringify(true)).toBe(expected);
        }
      });

      test('bounds plain H in dayOfMonth to 28 for February', () => {
        for (let i = 0; i < 400; i++) {
          const days = CronExpressionParser.parse('0 0 H 2 *', { hashSeed: `job-${i}` }).fields.dayOfMonth
            .values as number[];
          expect(days).toHaveLength(1);
          expect(days[0]).toBeGreaterThanOrEqual(1);
          expect(days[0]).toBeLessThanOrEqual(28);
        }

        for (const hashSeed of ['backup-8', 'backup-9', 'job-27']) {
          const days = CronExpressionParser.parse('0 0 H 2 *', { hashSeed }).fields.dayOfMonth.values as number[];
          expect(days[0]).toBeGreaterThanOrEqual(1);
          expect(days[0]).toBeLessThanOrEqual(28);
        }
      });

      test('bounds plain H in dayOfMonth to 30 for 30-day months', () => {
        for (let i = 0; i < 400; i++) {
          const days = CronExpressionParser.parse('0 0 H 4,6 *', { hashSeed: `job-${i}` }).fields.dayOfMonth
            .values as number[];
          expect(days).toHaveLength(1);
          expect(days[0]).toBeGreaterThanOrEqual(1);
          expect(days[0]).toBeLessThanOrEqual(30);
        }
      });

      test('bounds plain H in dayOfMonth for 0 0 H H *', () => {
        for (let i = 0; i < 400; i++) {
          const parsed = CronExpressionParser.parse('0 0 H H *', { hashSeed: `job-${i}` });
          const days = parsed.fields.dayOfMonth.values as number[];
          const months = parsed.fields.month.values as MonthRange[];
          expect(days).toHaveLength(1);
          expect(months).toHaveLength(1);
          expect(days[0]).toBeGreaterThanOrEqual(1);
          expect(days[0]).toBeLessThanOrEqual(CronDayOfMonth.hashMax(months));
        }
      });

      test('keeps the same day for 0 0 H * * as before', () => {
        const parsed = CronExpressionParser.parse('0 0 H * *', { hashSeed: 'F00D' });
        expect(parsed.fields.dayOfMonth.values).toEqual([12]);
        expect(parsed.stringify()).toBe('0 0 12 * *');
      });
    });
  });
});
```

Memory hints from previous shifts:
- Killed ConditionalExpression mutant src-cronexpressionparser-78 in src/CronExpressionParser.ts at line 198 by extending tests/CronExpressionParser.test.ts (commit e065178e3f9d6c7fb345d11c3abe8b7d486224c7).
- Killed EqualityOperator mutant src-cronexpressionparser-80 in src/CronExpressionParser.ts at line 198 by extending tests/CronExpressionParser.test.ts (commit 9ab9654a051e6432a1dcc6aa5bdc00d77d9fd060).
- Killed EqualityOperator mutant src-cronexpressionparser-47 in src/CronExpressionParser.ts at line 187 by extending tests/CronExpressionParser.test.ts (commit 82be3c031565a7134ac9bd991ae56397274fd5fe). --prompt-permission-mode fail-on-ask --format result-json --timeout 300 --no-memory-auto-save --deny-tool shell --deny-tool memory --reasoning-effort high
warning: Custom provider profile "tokenharbor" bypasses the URL allow-list; verify base_url=https://tokenharbor.ai is trusted before credentials are sent to it. (provider_profiles.tokenharbor)
tirion: session sess_5530d3fd501b57ca
tool: read_slice, src/CronExpressionParser.ts
tool: grep, hashedRange|parseHashed|H\(
tool: read_slice, src/CronExpressionParser.ts
tool: read_slice, tests/CronExpressionParser.test.ts
tool: read_slice, tests/CronExpressionParser.test.ts
tool: grep, MAX_FIELD_VALUES
tool: grep, MAX_FIELD_VALUES|too many values
tool: grep, min && max
tool: read_slice, src/CronExpressionParser.ts
tool: read_slice, src/CronExpressionParser.ts
tool: glob, src/fields/*.ts
tool: grep, H\(1-5\)|H\(5-10\),|\*/1,\*/1
tool: apply_patch, tests/CronExpressionParser.test.ts
tool: apply_patch, tests/CronExpressionParser.test.ts
tool: read_slice, tests/CronExpressionParser.test.ts
tool: apply_patch, tests/CronExpressionParser.test.ts
tool: apply_patch, tests/CronExpressionParser.test.ts
tool: apply_patch, tests/CronExpressionParser.test.ts
tool: invoke_deferred_tool, shell
tool: invoke_deferred_tool, shell, denied: `shell` is denied for this run by the `--deny-tool` / `denyTools` pattern "shell". Run restrictions are fixed before the run starts and cannot be widened from inside it: use the tools you have, or report what is blocked and why it is needed.

- `2026-12-19T15:26:35.860Z` **mutant_skipped** [src-cronexpressionparser-161] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronExpressionParser.test.ts ● CronExpressionParser › invalid expression › a hashed range in front of hashed steps still counts the steps against the value cap expect(received).toThrow(expected) Expected substring: "Constraint error, too many values in DayOfWeek field, expected at most 256" Received message: "CronDayOfWeek Validation error, duplicate values found: 0" [0m [90m 254 |[3...
- `2026-12-19T15:29:53.169Z` **mutant_retry** [src-cronexpressionparser-177] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronExpressionParser.test.ts ● CronExpressionParser › test expressions using hashed extension syntax › a hashed range or step the field cannot satisfy › needs both bounds before reading a hashed range, so a lone bound is not a range expect(received).toHaveLength(expected) Expected length: 1 Received length: 6 Received array: [[Function anonymous], [Function anonymous], [Function anonymo...
- `2026-12-19T15:31:52.143Z` **mutant_skipped** [src-cronexpressionparser-177] (gatekeeper) — Mutant src-cronexpressionparser-177 survived the new tests (1 remaining).
- `2026-12-19T15:33:20.412Z` **mutant_killed** [src-cronexpressionparser-222] (gatekeeper)
- `2026-12-19T15:34:54.690Z` **mutant_killed** [src-cronexpressionparser-223] (gatekeeper)
- `2026-12-19T15:36:00.618Z` **mutant_killed** [src-cronexpressionparser-232] (gatekeeper)
- `2026-12-19T15:37:33.247Z` **mutant_killed** [src-cronexpressionparser-243] (gatekeeper)
- `2026-12-19T15:41:17.882Z` **mutant_killed** [src-cronexpressionparser-256] (gatekeeper)
- `2026-12-19T15:44:42.837Z` **mutant_killed** [src-cronexpressionparser-274] (gatekeeper)
- `2026-12-19T15:47:28.668Z` **mutant_killed** [src-cronexpressionparser-295] (gatekeeper)
- `2026-12-19T15:50:23.627Z` **mutant_retry** [src-cronexpressionparser-351] (gatekeeper) — Mutant src-cronexpressionparser-351 survived the new tests (1 remaining).
- `2026-12-19T15:53:24.553Z` **mutant_skipped** [src-cronexpressionparser-351] (gatekeeper) — Mutant src-cronexpressionparser-351 survived the new tests (1 remaining).
- `2026-12-19T15:58:00.307Z` **mutant_retry** [src-cronexpressionparser-352] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronExpressionParser.test.ts ● CronExpressionParser › invalid expression › range with a non-numeric bound reports the constraint error even when the other bound is out of range expect(received).toThrow(expected) Expected substring: "Constraint error, got range NaN-70 expected range 0-59" Received message: "Invalid characters, got value: L-70" [0m [90m 242 |[39m [90m// Check for vali...
- `2026-12-19T16:02:09.537Z` **mutant_skipped** [src-cronexpressionparser-352] (gatekeeper) — Mutant src-cronexpressionparser-352 survived the new tests (2 remaining).
- `2026-12-19T16:07:20.945Z` **mutant_retry** [src-cronexpressionparser-353] (gatekeeper) — Mutant src-cronexpressionparser-353 survived the new tests (2 remaining).
- `2026-12-19T16:11:42.642Z` **mutant_skipped** [src-cronexpressionparser-353] (gatekeeper) — Mutant src-cronexpressionparser-353 survived the new tests (2 remaining).
- `2026-12-19T16:15:14.577Z` **mutant_retry** [src-cronexpressionparser-356] (gatekeeper) — Mutant src-cronexpressionparser-356 survived the new tests (1 remaining).
- `2026-12-19T16:17:05.353Z` **mutant_skipped** [src-cronexpressionparser-356] (gatekeeper) — Mutant src-cronexpressionparser-356 survived the new tests (1 remaining).
- `2026-12-19T16:18:38.125Z` **mutant_killed** [src-cronexpressionparser-52] (gatekeeper)
- `2026-12-19T16:22:01.019Z` **mutant_retry** [src-cronexpressionparser-172] (gatekeeper) — Mutant src-cronexpressionparser-172 survived the new tests (2 remaining).
- `2026-12-19T16:25:38.641Z` **mutant_skipped** [src-cronexpressionparser-172] (gatekeeper) — Mutant src-cronexpressionparser-172 survived the new tests (1 remaining).
- `2026-12-19T16:28:27.378Z` **mutant_retry** [src-cronexpressionparser-173] (gatekeeper) — Mutant src-cronexpressionparser-173 survived the new tests (1 remaining).
- `2026-12-19T16:31:36.853Z` **mutant_skipped** [src-cronexpressionparser-173] (gatekeeper) — Mutant src-cronexpressionparser-173 survived the new tests (1 remaining).
- `2026-12-19T16:34:12.308Z` **mutant_retry** [src-cronexpressionparser-191] (gatekeeper) — Mutant src-cronexpressionparser-191 survived the new tests (1 remaining).
- `2026-12-19T16:37:53.750Z` **mutant_skipped** [src-cronexpressionparser-191] (gatekeeper) — Mutant src-cronexpressionparser-191 survived the new tests (1 remaining).
- `2026-12-19T16:40:52.427Z` **mutant_retry** [src-cronexpressionparser-192] (gatekeeper) — Mutant src-cronexpressionparser-192 survived the new tests (1 remaining).
- `2026-12-19T16:43:38.319Z` **mutant_skipped** [src-cronexpressionparser-192] (gatekeeper) — Mutant src-cronexpressionparser-192 survived the new tests (1 remaining).
- `2026-12-19T16:44:47.439Z` **mutant_killed** [src-cronexpressionparser-245] (gatekeeper)
- `2026-12-19T16:46:14.135Z` **mutant_killed** [src-cronexpressionparser-246] (gatekeeper)
- `2026-12-19T16:47:35.863Z` **mutant_killed** [src-cronexpressionparser-404] (gatekeeper)
- `2026-12-19T16:51:47.536Z` **mutant_retry** [src-cronexpressionparser-425] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronExpressionParser.test.ts ● CronExpressionParser › a single numeric field with a leading zero keeps its positive value expect(received).toBe(expected) // Object.is equality Expected: "7 * * * * *" Received: "* * * * *" [0m [90m 1503 |[39m [36mconst[39m parsed [33m=[39m [33mCronExpressionParser[39m[33m.[39mparse([32m'07 * * * * *'[39m)[33m;[39m [90m 1504 |[39m expect(...
- `2026-12-19T16:55:10.235Z` **mutant_skipped** [src-cronexpressionparser-425] (gatekeeper) — Mutant src-cronexpressionparser-425 survived the new tests (1 remaining).
- `2026-12-19T16:58:02.010Z` **mutant_retry** [src-cronexpressionparser-26] (gatekeeper) — Test run 1/3 failed with exit code 1: FAIL tests/CronExpressionParser.test.ts ● CronExpressionParser › keeps the raw second value so a question-mark second survives parsing and stringify expect(received).toEqual(expected) // deep equality - Expected - 0 + Received + 59 Array [ 0, + 1, + 2, + 3, + 4, + 5, + 6, + 7, + 8, + 9, + 10, + 11, + 12, + 13, + 14, + 15, + 16, + 17, + 18, + 19, + 20, + 21, + 22, + 23, + 24, + 25, + 26, + 27, + 28...
- `2026-12-19T17:00:52.071Z` **mutant_killed** [src-cronexpressionparser-26] (gatekeeper)
- `2026-12-19T17:03:36.615Z` **mutant_killed** [src-cronexpressionparser-30] (gatekeeper)
- `2026-12-19T17:04:22.467Z` **provider_key_rotated** [src-cronexpressionparser-77] (system) — Provider rate limit or free quota reached; rotated to next configured credential.
- `2026-12-19T17:07:16.707Z` **mutant_retry** [src-cronexpressionparser-77] (gatekeeper) — Mutant src-cronexpressionparser-77 survived the new tests (1 remaining).
- `2026-12-19T17:11:28.000Z` **mutant_killed** [src-cronexpressionparser-77] (gatekeeper)
- `2026-12-19T17:13:48.705Z` **mutant_killed** [src-cronexpressionparser-170] (gatekeeper)
- `2026-12-19T17:23:28.098Z` **mutant_killed** [src-cronexpressionparser-174] (gatekeeper)
- `2026-12-19T17:25:46.341Z` **mutant_killed** [src-cronexpressionparser-189] (gatekeeper)
- `2026-12-19T17:29:11.922Z` **mutant_killed** [src-cronexpressionparser-193] (gatekeeper)
- `2026-12-19T17:32:57.455Z` **mutant_retry** [src-cronexpressionparser-436] (gatekeeper) — Mutant src-cronexpressionparser-436 survived the new tests (2 remaining).
- `2026-12-19T17:33:17.071Z` **time_cutoff** [src-cronexpressionparser-436] (system)
- `2026-12-19T17:33:17.072Z` **shift_completed** (system)
